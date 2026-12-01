const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { JSDOM } = require('jsdom');

jest.mock('electron', () => ({
  app: { getPath: jest.fn(() => require('os').tmpdir()) }
}));

jest.mock('../../napture/db/history', () => ({
  getSetting: jest.fn(() => null),
  setSetting: jest.fn(),
  getAllSettings: jest.fn(() => ({})),
  saveAllSettings: jest.fn()
}));

const rules = require('../../napture/custom-background-rules');

function buildPageWithStoredRules(storedRules) {
  const hist = require('../../napture/db/history');
  hist.getAllSettings.mockReturnValueOnce({
    customBackgroundRules: JSON.stringify(storedRules)
  });
  const { buildSettingsPage } = require('../../napture/settings-ui');
  return buildSettingsPage();
}

// Mounts only the Page Colors block of the generated settings script against
// the real markup, so the form wiring is exercised without booting the rest of
// the settings page (updates, containers, extensions).
function mountPageColorUi(html, options = {}) {
  const dom = new JSDOM(html, { runScripts: 'outside-only' });
  const win = dom.window;
  const saved = [];
  const toasts = [];

  win.escapeHtml = (str) => {
    if (str == null) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  };
  win.persistSetting = (key, value) => {
    saved.push({ key, value });
    return Promise.resolve(true);
  };
  win.showToast = (message) => { toasts.push(message); };
  win.naptureAPI = {
    saveSetting: win.persistSetting,
    capturePageForColorPick: jest.fn(),
    getSettings: options.settings ? () => Promise.resolve(options.settings) : undefined,
    onSettingChanged: options.onSettingChanged
  };

  win.eval(fs.readFileSync(path.join(__dirname, '../../napture/custom-background-rules.js'), 'utf8'));

  const script = html.match(/<script>([\s\S]*?)<\/script>/)[1];
  const start = script.indexOf('// --- Custom Page Background Rules ---');
  const end = script.indexOf('initContainerSettings();', start);
  expect(start).toBeGreaterThan(-1);
  expect(end).toBeGreaterThan(start);
  win.eval(script.slice(start, end));

  return { dom, win, saved, toasts };
}

describe('Custom background rules', () => {
  it('normalizes hex colors', () => {
    expect(rules.normalizeColor('#ABC')).toBe('#aabbcc');
    expect(rules.normalizeColor(' #1E3A5F ')).toBe('#1e3a5f');
    expect(rules.normalizeColor('red')).toBeNull();
    expect(rules.normalizeColor('#12345')).toBeNull();
    expect(rules.normalizeColor(null)).toBeNull();
  });

  it('normalizes bare hostnames and full URLs', () => {
    expect(rules.normalizeDomain('example.com')).toBe('example.com');
    expect(rules.normalizeDomain(' HTTPS://WWW.Example.COM/path?q=1 ')).toBe('www.example.com');
    expect(rules.normalizeDomain('example.com:8443')).toBe('example.com');
    expect(rules.normalizeDomain('example.com.')).toBe('example.com');
    expect(rules.normalizeDomain('localhost')).toBe('localhost');
  });

  it('rejects domains that are not plain http(s) hostnames', () => {
    expect(rules.normalizeDomain('')).toBeNull();
    expect(rules.normalizeDomain('ftp://example.com')).toBeNull();
    expect(rules.normalizeDomain('https://user:pass@example.com')).toBeNull();
    expect(rules.normalizeDomain('*.example.com')).toBeNull();
    expect(rules.normalizeDomain('not a domain')).toBeNull();
    expect(rules.normalizeDomain(null)).toBeNull();
  });

  it('parses stored JSON and drops invalid entries', () => {
    const parsed = rules.parseRules(JSON.stringify([
      { id: 'a', domain: 'Example.com', color: '#ABC', includeSubdomains: true },
      { domain: 'bad', color: 'nope' },
      null,
      { id: 'b', domain: 'other.com', color: '#112233' }
    ]));

    expect(parsed).toHaveLength(2);
    expect(parsed[0]).toMatchObject({ domain: 'example.com', color: '#aabbcc', includeSubdomains: true });
    expect(parsed[1]).toMatchObject({ domain: 'other.com', color: '#112233', includeSubdomains: false });
    expect(rules.parseRules('not json')).toEqual([]);
    expect(rules.parseRules('')).toEqual([]);
    expect(rules.parseRules({})).toEqual([]);
  });

  it('matches a domain only when subdomains are not included', () => {
    const rule = { domain: 'example.com', color: '#112233', includeSubdomains: false };
    expect(rules.ruleMatchesUrl(rule, 'https://example.com/page')).toBe(true);
    expect(rules.ruleMatchesUrl(rule, 'http://EXAMPLE.com/')).toBe(true);
    expect(rules.ruleMatchesUrl(rule, 'https://www.example.com/')).toBe(false);
  });

  it('matches subdomains when the rule includes them', () => {
    const rule = { domain: 'example.com', color: '#112233', includeSubdomains: true };
    expect(rules.ruleMatchesUrl(rule, 'https://example.com/')).toBe(true);
    expect(rules.ruleMatchesUrl(rule, 'https://www.example.com/')).toBe(true);
    expect(rules.ruleMatchesUrl(rule, 'https://deep.www.example.com/')).toBe(true);
    expect(rules.ruleMatchesUrl(rule, 'https://notexample.com/')).toBe(false);
    expect(rules.ruleMatchesUrl(rule, 'https://example.com.evil.test/')).toBe(false);
  });

  it('never matches internal or non-http pages', () => {
    const rule = { domain: 'example.com', color: '#112233', includeSubdomains: true };
    expect(rules.findRuleForUrl([rule], 'napture://settings')).toBeNull();
    expect(rules.findRuleForUrl([rule], 'file:///tmp/page.html')).toBeNull();
    expect(rules.findRuleForUrl([rule], 'about:blank')).toBeNull();
  });

  it('picks the most specific matching rule', () => {
    const parsed = rules.parseRules([
      { id: 'root', domain: 'example.com', color: '#111111', includeSubdomains: true },
      { id: 'www', domain: 'www.example.com', color: '#222222', includeSubdomains: false }
    ]);

    expect(rules.findRuleForUrl(parsed, 'https://www.example.com/')).toMatchObject({ id: 'www', color: '#222222' });
    expect(rules.findRuleForUrl(parsed, 'https://docs.example.com/')).toMatchObject({ id: 'root', color: '#111111' });
    expect(rules.findRuleForUrl(parsed, 'https://example.com/')).toMatchObject({ id: 'root' });
  });

  it('serializes normalized rules and keeps one rule per domain', () => {
    const serialized = rules.serializeRules([
      { id: 'one', domain: 'Example.com', color: '#ABC' },
      { id: 'two', domain: 'example.com', color: '#0099ff', includeSubdomains: true },
      { id: 'three', domain: 'other.com', color: '#000' }
    ]);
    const parsed = JSON.parse(serialized);

    expect(parsed).toHaveLength(2);
    expect(parsed[0]).toMatchObject({ id: 'one', domain: 'example.com', color: '#0099ff', includeSubdomains: true });
    expect(parsed[1]).toMatchObject({ domain: 'other.com', color: '#000000' });
  });

  it('upserts and removes rules', () => {
    let list = rules.upsertRule([], { domain: 'example.com', color: '#111111' });
    expect(list).toHaveLength(1);
    const id = list[0].id;

    list = rules.upsertRule(list, { id, domain: 'example.com', color: '#222222', includeSubdomains: true });
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ id, color: '#222222', includeSubdomains: true });

    list = rules.upsertRule(list, { domain: 'other.com', color: '#333333' });
    expect(list).toHaveLength(2);

    expect(rules.removeRule(list, id)).toHaveLength(1);
    expect(rules.removeRule(list, 'missing')).toHaveLength(2);
  });

  it('loads as a plain browser script', () => {
    const source = fs.readFileSync(path.join(__dirname, '../../napture/custom-background-rules.js'), 'utf8');
    const sandbox = { window: {}, URL };
    vm.runInNewContext(source, sandbox);
    expect(typeof sandbox.window.NaptureCustomBackgroundRules.findRuleForUrl).toBe('function');
  });
});

describe('Custom page colors in Settings', () => {
  it('adds a Page Colors section with the manual color and eyedropper controls', () => {
    const { buildSettingsPage } = require('../../napture/settings-ui');
    const html = buildSettingsPage();

    expect(html).toContain('data-target="page-colors"');
    expect(html).toContain('id="sec-page-colors"');
    expect(html).toContain('id="page-color-domain"');
    expect(html).toContain('id="page-color-input"');
    expect(html).toContain('id="page-color-hex"');
    expect(html).toContain('id="page-color-subdomains"');
    expect(html).toContain('id="btn-save-page-color"');
    expect(html).toContain('id="btn-pick-page-color"');
    expect(html).toContain('id="page-color-rules-container"');
    expect(html).toContain('id="page-color-picker-canvas"');
    expect(html).toContain('capturePageForColorPick');
  });

  it('nests the form controls inside the Page Colors section', () => {
    const { buildSettingsPage } = require('../../napture/settings-ui');
    const dom = new JSDOM(buildSettingsPage());
    const section = dom.window.document.getElementById('sec-page-colors');

    expect(section).not.toBeNull();
    expect(section.querySelector('#page-color-form-title')).not.toBeNull();
    expect(section.querySelector('#page-color-domain')).not.toBeNull();
    expect(section.querySelector('#page-color-input')).not.toBeNull();
    expect(section.querySelector('#page-color-subdomains')).not.toBeNull();
    expect(section.querySelector('#btn-pick-page-color')).not.toBeNull();
    expect(section.querySelector('#page-color-rules-container')).not.toBeNull();
    expect(dom.window.document.getElementById('page-color-picker-overlay')).not.toBeNull();
  });

  it('defaults to storing no rules', () => {
    const { getDefaultSettings } = require('../../napture/settings-ui');
    expect(getDefaultSettings().customBackgroundRules).toBe('[]');
  });

  it('keeps the generated settings script syntactically valid with the rules module', () => {
    const { buildSettingsPage } = require('../../napture/settings-ui');
    const html = buildSettingsPage();
    const scriptCode = html.match(/<script>([\s\S]*?)<\/script>/)[1];

    expect(() => new vm.Script(scriptCode)).not.toThrow();
    expect(scriptCode).toContain('NaptureCustomBackgroundRules');
    expect(scriptCode).toContain("persistSetting('customBackgroundRules'");
  });

  it('renders saved rules with their domain scope', () => {
    const html = buildPageWithStoredRules([
      { id: 'a', domain: 'example.com', color: '#123456', includeSubdomains: true },
      { id: 'b', domain: 'other.com', color: '#abcdef', includeSubdomains: false }
    ]);
    const { win } = mountPageColorUi(html);
    const doc = win.document;

    expect(doc.querySelectorAll('.page-color-rule-row')).toHaveLength(2);
    const badges = Array.from(doc.querySelectorAll('.page-color-badge')).map((el) => el.textContent);
    expect(badges).toEqual(['Domain + subdomains', 'Domain only']);
    expect(doc.querySelector('.page-color-swatch').style.backgroundColor).toBe('rgb(18, 52, 86)');
  });

  it('adds, edits and deletes a rule through the settings UI', () => {
    const html = buildPageWithStoredRules([]);
    const { win, saved, toasts } = mountPageColorUi(html);
    const doc = win.document;

    doc.getElementById('page-color-domain').value = 'example.com';
    doc.getElementById('page-color-hex').value = '#ABC';
    doc.getElementById('page-color-subdomains').checked = true;
    doc.getElementById('btn-save-page-color').click();

    expect(saved).toHaveLength(1);
    expect(saved[0].key).toBe('customBackgroundRules');
    let stored = JSON.parse(saved[0].value);
    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatchObject({ domain: 'example.com', color: '#aabbcc', includeSubdomains: true });
    expect(doc.querySelectorAll('.page-color-rule-row')).toHaveLength(1);
    expect(doc.querySelector('.page-color-badge').textContent).toBe('Domain + subdomains');
    expect(toasts).toContain('Color rule saved');

    doc.querySelector('.btn-edit-page-color').click();
    expect(doc.getElementById('page-color-domain').value).toBe('example.com');
    expect(doc.getElementById('page-color-hex').value).toBe('#aabbcc');

    doc.getElementById('page-color-hex').value = '#112233';
    doc.getElementById('page-color-subdomains').checked = false;
    doc.getElementById('btn-save-page-color').click();

    stored = JSON.parse(saved[saved.length - 1].value);
    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatchObject({ domain: 'example.com', color: '#112233', includeSubdomains: false });
    expect(doc.querySelector('.page-color-badge').textContent).toBe('Domain only');

    doc.querySelector('.btn-delete-page-color').click();
    expect(JSON.parse(saved[saved.length - 1].value)).toEqual([]);
    expect(doc.querySelector('.page-color-empty')).not.toBeNull();
  });

  it('re-reads saved rules instead of trusting the page snapshot', async () => {
    const html = buildPageWithStoredRules([]);
    const liveRules = [
      { id: 'live', domain: 'live.example', color: '#445566', includeSubdomains: false }
    ];
    const { win } = mountPageColorUi(html, {
      settings: { customBackgroundRules: JSON.stringify(liveRules) }
    });

    await Promise.resolve();
    await Promise.resolve();

    expect(win.document.querySelectorAll('.page-color-rule-row')).toHaveLength(1);
    expect(win.document.querySelector('.page-color-rule-info .row-label').textContent).toBe('live.example');
  });

  it('rejects invalid and duplicate rules without saving them', () => {
    const html = buildPageWithStoredRules([
      { id: 'a', domain: 'example.com', color: '#123456', includeSubdomains: false }
    ]);
    const { win, saved } = mountPageColorUi(html);
    const doc = win.document;

    doc.getElementById('page-color-domain').value = 'not a domain';
    doc.getElementById('page-color-hex').value = '#123456';
    doc.getElementById('btn-save-page-color').click();
    expect(saved).toHaveLength(0);
    expect(doc.getElementById('page-color-rule-status').textContent).toContain('valid domain');

    doc.getElementById('page-color-domain').value = 'example.com';
    doc.getElementById('page-color-hex').value = 'nope';
    doc.getElementById('btn-save-page-color').click();
    expect(saved).toHaveLength(0);

    doc.getElementById('page-color-hex').value = '#654321';
    doc.getElementById('btn-save-page-color').click();
    expect(saved).toHaveLength(0);
    expect(doc.getElementById('page-color-rule-status').textContent).toContain('already exists');
  });

  it('wires the main process to override themed pages and capture a sample', () => {
    const mainSource = fs.readFileSync(path.join(__dirname, '../../napture/main.js'), 'utf8');
    const preloadSource = fs.readFileSync(path.join(__dirname, '../../napture/preload.js'), 'utf8');

    expect(mainSource).toContain("require('./custom-background-rules')");
    expect(mainSource).toContain('getCustomPageBackground(');
    expect(mainSource).toContain('refreshAllTabBackgrounds()');
    expect(mainSource).toContain("'capture-page-for-color-pick'");
    expect(mainSource).toContain("key === 'customBackgroundRules'");
    expect(preloadSource).toContain('capturePageForColorPick');
  });
});
