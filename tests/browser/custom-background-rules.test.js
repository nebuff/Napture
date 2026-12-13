const settingsPageScript = require('fs').readFileSync(require('path').resolve(__dirname, '../../napture/pages/settings-page.js'), 'utf8');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { readMainSource } = require('./helpers/main-source');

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

describe('Custom page colors storage', () => {
  it('defaults to storing no rules', () => {
    const { getDefaultSettings } = require('../../napture/settings-ui');
    expect(getDefaultSettings().customBackgroundRules).toBe('[]');
  });

  it('no longer renders the removed Page Colors settings section', () => {
    const { buildSettingsPage } = require('../../napture/settings-ui');
    const html = buildSettingsPage() + settingsPageScript;

    expect(html).not.toContain('data-target="page-colors"');
    expect(html).not.toContain('id="sec-page-colors"');
    expect(html).not.toContain('id="page-color-domain"');
    expect(html).not.toContain('capturePageForColorPick');
  });

  it('keeps the rules module wired into the main process', () => {
    const mainSource = readMainSource();

    expect(mainSource).toContain("require('./custom-background-rules')");
    expect(mainSource).toContain('getCustomPageBackground(');
    expect(mainSource).toContain('refreshAllTabBackgrounds()');
    expect(mainSource).toContain("key === 'customBackgroundRules'");
  });
});
