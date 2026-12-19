const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');
const blockAi = require('../../napture/block-ai');
const siteData = require('../../napture/site-data');
const registerBlockAiIpc = require('../../napture/main/ipc/block-ai');

const settingsScript = fs.readFileSync(path.resolve(__dirname, '../../napture/pages/settings-page.js'), 'utf8');
const sharedUiScript = fs.readFileSync(path.resolve(__dirname, '../../napture/pages/shared-ui.js'), 'utf8');
const releaseNotesScript = fs.readFileSync(path.resolve(__dirname, '../../napture/release-notes.js'), 'utf8');

function inlinePageScripts(html) {
  return html
    .replace('<script src="napture://pages/release-notes.js"></script>', '<script>' + releaseNotesScript + '</script>')
    .replace('<script src="napture://pages/settings-page.js"></script>', '<script>' + settingsScript + '</script>')
    .replace('<script src="napture://pages/shared-ui.js"></script>', '<script>' + sharedUiScript + '</script>');
}

jest.mock('electron', () => ({
  app: { getPath: jest.fn(() => require('os').tmpdir()) }
}));

jest.mock('../../napture/db/history', () => ({
  getSetting: jest.fn(() => null),
  setSetting: jest.fn(),
  getAllSettings: jest.fn(() => ({})),
  saveAllSettings: jest.fn()
}));

describe('Block AI rules', () => {
  const allSettings = { blockAi: true, blockAiFeatures: blockAi.FEATURE_ORDER.slice(), blockAiSites: {} };

  it('matches the Google sites and paths from the original extension', () => {
    expect(blockAi.matchSite('https://docs.google.com/document/d/abc/edit')).toMatchObject({ family: 'workspace', host: 'docs.google.com' });
    expect(blockAi.matchSite('https://docs.google.com/spreadsheets/d/abc/edit')).toMatchObject({ family: 'workspace' });
    expect(blockAi.matchSite('https://docs.google.com/presentation/d/abc/edit')).toMatchObject({ family: 'workspace' });
    expect(blockAi.matchSite('https://docs.google.com/')).toBeNull();
    expect(blockAi.matchSite('https://drive.google.com/drive/my-drive')).toMatchObject({ family: 'drive' });
    expect(blockAi.matchSite('https://mail.google.com/mail/u/0/')).toMatchObject({ family: 'gmail' });
    expect(blockAi.matchSite('https://www.google.com/search?q=ai')).toMatchObject({ family: 'search' });
    expect(blockAi.matchSite('https://www.google.co.uk/search?q=ai')).toMatchObject({ family: 'search' });
    expect(blockAi.matchSite('https://example.com/')).toBeNull();
  });

  it('builds the extension CSS rules for the enabled features', () => {
    const docCss = blockAi.buildCss('https://docs.google.com/document/d/1/edit', allSettings);
    expect(docCss).toContain('.appsElementsSidekickRoot');
    expect(docCss).toContain('.kixWizBarkickWrapper');
    expect(docCss).toContain('.inlineFabBubbleContainerRefineButtonContainer');
    expect(docCss).toContain('.goog-menuitem:has([class*="-spark-"])');
    expect(docCss).toContain('#textToSpeechToolbarButton');
    expect(docCss).toContain('[aria-label^="Generate an image" i]');
    expect(docCss).toContain('display: none !important;');

    const driveCss = blockAi.buildCss('https://drive.google.com/drive/my-drive', allSettings);
    expect(driveCss).toContain('#askGemini');
    expect(driveCss).toContain('[role="menuitem"][aria-label*="Gemini" i]');

    const gmailCss = blockAi.buildCss('https://mail.google.com/mail/u/0/', allSettings);
    expect(gmailCss).toContain('[command="sdt"]');
    expect(gmailCss).toContain('Help me write');

    const searchCss = blockAi.buildCss('https://www.google.com/search?q=ai', allSettings);
    expect(searchCss).toContain('[jsname="ZLxsqf"]');
    expect(searchCss).toContain('AI Mode');

    expect(blockAi.buildCss('https://example.com/', allSettings)).toBe('');
    expect(blockAi.buildCss('https://docs.google.com/document/d/1/edit', { ...allSettings, blockAi: false })).toBe('');
  });

  it('uses global feature toggles and migrates old profile names', () => {
    const panelOnly = { blockAi: true, blockAiFeatures: ['panel'], blockAiSites: {} };
    const docCss = blockAi.buildCss('https://docs.google.com/document/d/1/edit', panelOnly);
    expect(docCss).toContain('.appsElementsSidekickRoot');
    expect(docCss).not.toContain('.kixWizBarkickWrapper');
    expect(blockAi.buildCss('https://drive.google.com/drive/my-drive', panelOnly)).toContain('.appsElementsSidekickRoot');
    expect(blockAi.buildCss('https://drive.google.com/drive/my-drive', panelOnly)).not.toContain('#askGemini');
    expect(blockAi.getPagePlan('https://docs.google.com/document/d/1/edit', { blockAi: true, blockAiFeatures: ['menus'], blockAiSites: {} }).menuSweep).toBe(true);

    const workspace = { blockAi: true, blockAiGroup: 'workspace', blockAiSites: {} };
    expect(blockAi.buildCss('https://docs.google.com/document/d/1/edit', workspace)).toContain('.kixWizBarkickWrapper');
    const migratedDriveCss = blockAi.buildCss('https://drive.google.com/drive/my-drive', workspace);
    expect(migratedDriveCss).toContain('.appsElementsSidekickRoot');
    expect(migratedDriveCss).not.toContain('#askGemini');
    expect(migratedDriveCss).not.toContain('[role="menuitem"]');
    expect(blockAi.normalizeGlobalFeatures('all')).toEqual(blockAi.FEATURE_ORDER);
    expect(blockAi.normalizeGlobalFeatures('drive')).toEqual(['panel', 'askbutton', 'drivechip', 'drivemenu']);
    expect(blockAi.normalizeGlobalFeatures([])).toEqual([]);
  });

  it('applies a per-site override even when the global Block AI switch is off', () => {
    const siteOverride = {
      blockAi: false,
      blockAiFeatures: blockAi.FEATURE_ORDER.slice(),
      blockAiSites: { 'docs.google.com': ['panel'] }
    };
    const css = blockAi.buildCss('https://docs.google.com/document/d/1/edit', siteOverride);
    expect(css).toContain('.appsElementsSidekickRoot');
    expect(css).not.toContain('.kixWizBarkickWrapper');
  });

  it('lets a per-site feature list override the global choice', () => {
    const siteOnly = {
      blockAi: true,
      blockAiFeatures: blockAi.FEATURE_ORDER.slice(),
      blockAiSites: { 'drive.google.com': ['drivechip'] }
    };
    const driveCss = blockAi.buildCss('https://drive.google.com/drive/my-drive', siteOnly);
    expect(driveCss).toContain('#askGemini');
    expect(driveCss).not.toContain('[role="menuitem"]');
    expect(driveCss).not.toContain('.appsElementsSidekickRoot');

    const none = {
      blockAi: true,
      blockAiFeatures: blockAi.FEATURE_ORDER.slice(),
      blockAiSites: { 'docs.google.com': [] }
    };
    expect(blockAi.buildCss('https://docs.google.com/document/d/1/edit', none)).toBe('');
  });

  it('declares the Docs menu sweep only when the menus feature is active', () => {
    expect(blockAi.getPagePlan('https://docs.google.com/document/d/1/edit', allSettings).menuSweep).toBe(true);
    const noMenus = {
      blockAi: true,
      blockAiFeatures: blockAi.FEATURE_ORDER.slice(),
      blockAiSites: { 'docs.google.com': ['panel'] }
    };
    expect(blockAi.getPagePlan('https://docs.google.com/document/d/1/edit', noMenus).menuSweep).toBe(false);
  });
});

describe('Block AI menu sweep', () => {
  it('hides matching Docs menu entries and restores them when turned off', () => {
    const dom = new JSDOM(
      '<div id="docs-menubar">' +
        '<div class="menu-button" aria-label="Gemini">Gemini</div>' +
        '<div class="menu-button" aria-label="File">File</div>' +
      '</div>' +
      '<div class="goog-menuitem"><div class="goog-menuitem-content"><span>Help me write</span></div></div>' +
      '<div class="goog-menuitem"><div class="goog-menuitem-content"><span>Rename</span></div></div>',
      { runScripts: 'dangerously' }
    );

    try {
      const document = dom.window.document;
      dom.window.eval(blockAi.buildMenuSweepScript(true));
      const gemini = document.querySelector('[aria-label="Gemini"]');
      const help = document.querySelector('.goog-menuitem .goog-menuitem-content span').parentElement.parentElement;
      const rename = document.querySelectorAll('.goog-menuitem')[1];
      expect(gemini.style.display).toBe('none');
      expect(help.style.display).toBe('none');
      expect(rename.style.display).toBe('');

      dom.window.eval(blockAi.buildMenuSweepScript(false));
      expect(gemini.style.display).toBe('');
      expect(help.style.display).toBe('');
      expect(gemini.dataset.naptureBlockAiHidden).toBeUndefined();
    } finally {
      dom.window.close();
    }
  });
});

describe('Block AI per-site IPC', () => {
  function setup(initialSites = {}, target = null) {
    let sites = initialSites;
    const handlers = {};
    const reloadTabsForSite = jest.fn();
    const applyBlockAiToAllTabs = jest.fn();
    const broadcastSiteDataChanged = jest.fn();
    registerBlockAiIpc({
      ipcMain: { handle: (channel, fn) => { handlers[channel] = fn; } },
      siteData,
      blockAi,
      readBlockAiSites: () => blockAi.normalizeSites(sites),
      writeBlockAiSites: (next) => {
        sites = blockAi.normalizeSites(next);
        return sites;
      },
      readBlockAiSettings: () => ({
        blockAi: true,
        blockAiFeatures: blockAi.FEATURE_ORDER.slice(),
        blockAiSites: blockAi.normalizeSites(sites)
      }),
      reloadTabsForSite,
      applyBlockAiToAllTabs,
      broadcastSiteDataChanged,
      getPageActionTarget: () => target
    });
    return {
      handler: handlers['block-ai:set-site-features'],
      stateHandler: handlers['block-ai:site-state'],
      getSites: () => sites,
      reloadTabsForSite,
      broadcastSiteDataChanged
    };
  }

  it('saves only supported features for a supported site', () => {
    const harness = setup();
    const result = harness.handler(null, {
      host: 'drive.google.com',
      features: ['drivechip', 'unknown', 'drivechip']
    });

    expect(result).toEqual({ ok: true, host: 'drive.google.com', features: ['drivechip'], override: true });
    expect(harness.getSites()).toEqual({ 'drive.google.com': ['drivechip'] });
    expect(harness.reloadTabsForSite).toHaveBeenCalledWith('drive.google.com', null);
    expect(harness.broadcastSiteDataChanged).toHaveBeenCalled();
  });

  it('resets a site override and rejects unsupported hosts', () => {
    const harness = setup({ 'docs.google.com': ['panel', 'menus'] });
    expect(harness.handler(null, { host: 'docs.google.com', reset: true })).toEqual({
      ok: true,
      host: 'docs.google.com',
      features: null,
      override: false
    });
    expect(harness.getSites()).toEqual({});

    const bad = harness.handler(null, { host: 'example.com', features: ['panel'] });
    expect(bad.ok).toBe(false);
  });

  it('turns AI Blocker on and off for a site from the menu', () => {
    const harness = setup();
    expect(harness.handler(null, { host: 'drive.google.com', enabled: true })).toEqual({
      ok: true,
      host: 'drive.google.com',
      features: ['panel', 'askbutton', 'drivechip', 'drivemenu'],
      override: true
    });
    expect(harness.getSites()).toEqual({
      'drive.google.com': ['panel', 'askbutton', 'drivechip', 'drivemenu']
    });
    expect(harness.handler(null, { host: 'drive.google.com', enabled: false })).toEqual({
      ok: true,
      host: 'drive.google.com',
      features: [],
      override: true
    });
    expect(harness.getSites()).toEqual({ 'drive.google.com': [] });
  });

  it('reports when AI Blocker is available and on for the page', () => {
    const supported = setup({ 'docs.google.com': ['panel'] }, {
      url: 'https://docs.google.com/document/d/1/edit'
    });
    expect(supported.stateHandler(null)).toEqual({
      ok: true,
      host: 'docs.google.com',
      supported: true,
      blocking: true
    });

    const unsupported = setup({}, { url: 'https://github.com/nebuff/Napture' });
    expect(unsupported.stateHandler(null)).toEqual({
      ok: true,
      host: 'github.com',
      supported: false,
      blocking: false
    });
  });
});

describe('Block AI in Site settings payload', () => {
  it('includes supported AI features and keeps hosts with only Block AI rules listed', async () => {
    const registerSiteDataIpc = require('../../napture/main/ipc/site-data');
    const handlers = new Map();
    const targetSession = {
      cookies: { get: () => Promise.resolve([]) },
      clearData: () => Promise.resolve()
    };
    registerSiteDataIpc({
      ipcMain: { handle: (name, fn) => handlers.set(name, fn) },
      session: { defaultSession: targetSession },
      containerStore: {
        DEFAULT_CONTAINER_ID: 'none',
        normalizeContainerId: (id) => id || 'none',
        getContainer: (id) => ({ id, name: 'Default' }),
        getSessionForContainer: () => targetSession
      },
      siteData,
      historyDb: {
        getHistorySiteSummary: () => [{ host: 'docs.google.com', history_count: 2, last_visited_timestamp: 10 }]
      },
      clearAllHistory: () => true,
      readSitePermissions: () => ({}),
      writeSitePermissions: () => {},
      readAdBlockAllowlist: () => [],
      blockAi,
      readBlockAiSettings: () => ({
        blockAi: true,
        blockAiFeatures: blockAi.FEATURE_ORDER.slice(),
        blockAiSites: { 'drive.google.com': ['drivechip'] }
      }),
      broadcastSiteDataChanged: () => {},
      getPageActionTarget: () => null
    });

    const payload = await handlers.get('site-data:list')(null, { containerId: 'none' });
    expect(payload.supported.blockAi).toBe(true);

    const doc = payload.sites.find((site) => site.host === 'docs.google.com');
    expect(doc.blockAi.enabled).toBe(true);
    expect(doc.blockAi.override).toBe(false);
    expect(doc.blockAi.features.map((feature) => feature.key)).toEqual([
      'panel', 'askbutton', 'bottombar', 'refine', 'menus', 'listen', 'sidetools'
    ]);
    expect(doc.blockAi.features.every((feature) => feature.checked)).toBe(true);

    const drive = payload.sites.find((site) => site.host === 'drive.google.com');
    expect(drive).toBeTruthy();
    expect(drive.blockAi.override).toBe(true);
    expect(drive.blockAi.features.filter((feature) => feature.checked).map((feature) => feature.key)).toEqual(['drivechip']);
  });
});

describe('Block AI settings UI', () => {
  beforeEach(() => {
    jest.resetModules();
  });

  it('renders the Block AI toggle and feature toggles in Privacy & Security', () => {
    const { buildSettingsPage } = require('../../napture/settings-ui');
    const html = buildSettingsPage();
    const escape = (value) => String(value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');

    expect(html).toContain('id="sec-privacy"');
    expect(html).toContain('id="setting-blockAi"');
    expect(html).toContain('id="setting-blockAiFeatures"');
    expect(html).not.toContain('id="setting-blockAiGroup"');
    expect(html).toContain('Block AI');
    expect(html).toContain('What to block');
    expect(html).toContain('All Google sites');
    for (const key of blockAi.FEATURE_ORDER) {
      expect(html).toContain('type="checkbox" value="' + key + '"');
      expect(html).toContain(escape(blockAi.FEATURES[key]));
    }
  });

  it('renders per-site feature checkboxes and saves changes', async () => {
    const { buildSettingsPage } = require('../../napture/settings-ui');
    const siteChanges = [];
    const settingChanges = [];
    let payload = {
      supported: { cookies: true, cache: true, history: true, permissions: true, blockAi: true },
      sites: [{
        host: 'docs.google.com',
        origins: ['https://docs.google.com'],
        historyCount: 1,
        historyLastVisit: Date.now(),
        cookieCount: 0,
        lastUsed: Date.now(),
        permissions: [],
        adBlockAllowlisted: false,
        blockAi: {
          enabled: true,
          override: false,
          features: [
            { key: 'panel', label: 'Gemini side panel', checked: true },
            { key: 'menus', label: 'Menu entries', checked: true }
          ]
        }
      }]
    };
    const api = {
      getSettings: () => Promise.resolve({}),
      saveSetting: (key, value) => {
        settingChanges.push({ key, value });
        return Promise.resolve(true);
      },
      getContainers: () => Promise.resolve({ containers: [], sites: {}, defaultContainerId: 'none' }),
      onContainersChanged: () => () => {},
      onSettingChanged: () => () => {},
      onSettingsNavigate: () => () => {},
      onBrowserDataImported: () => () => {},
      getSiteData: () => Promise.resolve(payload),
      setBlockAiSiteRules: (payloadChange) => {
        siteChanges.push(payloadChange);
        payload = {
          ...payload,
          sites: [{
            ...payload.sites[0],
            blockAi: {
              enabled: true,
              override: true,
              features: payload.sites[0].blockAi.features.map((feature) => ({
                ...feature,
                checked: payloadChange.features.includes(feature.key)
              }))
            }
          }]
        };
        return Promise.resolve({ ok: true, host: payloadChange.host, features: payloadChange.features });
      }
    };

    const dom = new JSDOM(inlinePageScripts(buildSettingsPage()), {
      runScripts: 'dangerously',
      pretendToBeVisual: true,
      beforeParse(window) {
        window.naptureAPI = new Proxy(api, {
          get(target, prop) {
            if (prop in target) return target[prop];
            return () => Promise.resolve(null);
          }
        });
        window.scrollTo = () => {};
      }
    });

    try {
      await new Promise((resolve) => setTimeout(resolve, 60));
      const document = dom.window.document;

      const featureBox = document.querySelector('#setting-blockAiFeatures input[value="menus"]');
      expect(featureBox).not.toBeNull();
      expect(featureBox.checked).toBe(true);
      featureBox.checked = false;
      featureBox.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(settingChanges.filter((change) => change.key === 'blockAiFeatures')).toEqual([{
        key: 'blockAiFeatures',
        value: blockAi.FEATURE_ORDER.filter((key) => key !== 'menus')
      }]);

      document.querySelector('.nb-nav__item[data-target="sites"]').click();
      await new Promise((resolve) => setTimeout(resolve, 30));

      document.querySelector('.site-settings-row [data-site-open]').click();
      const detail = document.getElementById('site-settings-detail');
      expect(detail).not.toBeNull();
      expect(detail.textContent).toContain('Site Blocker');
      expect(detail.textContent).toContain('Allow Ads and Trackers');
      expect(detail.textContent).toContain('AI Blocker');
      const blocker = detail.querySelector('.site-blocker-section');
      expect(blocker).not.toBeNull();
      expect(blocker.querySelector('[data-site-adblock-allowlist]')).not.toBeNull();
      const boxes = detail.querySelectorAll('[data-site-block-ai]');
      expect(boxes).toHaveLength(2);
      expect(boxes[0].checked).toBe(true);
      expect(boxes[1].checked).toBe(true);

      boxes[0].checked = false;
      boxes[0].dispatchEvent(new dom.window.Event('change', { bubbles: true }));
      await new Promise((resolve) => setTimeout(resolve, 30));

      expect(siteChanges).toEqual([{
        host: 'docs.google.com',
        features: ['menus'],
        reset: false
      }]);
      const updatedBoxes = document.querySelectorAll('#site-settings-detail [data-site-block-ai]');
      expect(updatedBoxes[0].checked).toBe(false);
      expect(updatedBoxes[1].checked).toBe(true);
      expect(document.querySelector('[data-site-block-ai-reset]')).not.toBeNull();
    } finally {
      dom.window.close();
    }
  });
});
