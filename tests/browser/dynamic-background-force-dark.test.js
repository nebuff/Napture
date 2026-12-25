/**
 * @jest-environment jsdom
 */
const fs = require('fs');
const path = require('path');
const sitePalette = require('../../napture/site-palette');
const forceDarkMode = require('../../napture/force-dark-mode');
const { buildTintPayload } = require('../../napture/system-page-theme');
const { buildPopupTheme, popupWindowBackground } = require('../../napture/popup-chrome-theme');
const { getStartupHtml } = require('../../napture/startup-ui');
const {
  loadRendererFixture,
  setRendererSetting,
  sendThemeColor
} = require('./helpers/renderer-fixture');

const root = path.resolve(__dirname, '../..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

describe('Shared dynamic-background force dark rule', () => {
  test('keeps force-dark-off dynamic backgrounds exactly as they were', () => {
    expect(sitePalette.resolveDynamicBackgroundColor('#f5f5f5', false)).toBe('#f5f5f5');
    expect(sitePalette.resolveDynamicBackgroundColor('#f5f5f5', { forceDarkMode: false })).toBe('#f5f5f5');
    expect(sitePalette.buildSitePalette('#f5f5f5').isLight).toBe(true);
    expect(buildTintPayload('#f0f0f0', true)).toEqual({ enabled: true, color: '#f0f0f0', isLight: true });

    const theme = buildPopupTheme({ color: '#f5f5f5', dynamicBackground: true });
    expect(theme.isLight).toBe(true);
    expect(theme.tokens['--bg-darkest']).toBe('#f5f5f5');
  });

  test('applies the force dark filter treatment to light dynamic tones', () => {
    expect(sitePalette.FORCE_DARK_TREATMENT).toBe('invert(1) hue-rotate(180deg)');
    expect(sitePalette.FORCE_DARK_BACKGROUND).toBe('#ffffff');
    expect(forceDarkMode.DARK_MODE_CSS).toContain(sitePalette.FORCE_DARK_TREATMENT);
    expect(forceDarkMode.DARK_MODE_CSS).toContain(`background-color: ${sitePalette.FORCE_DARK_BACKGROUND}`);

    expect(sitePalette.resolveDynamicBackgroundColor('#ffffff', true)).toBe('#000000');
    expect(sitePalette.resolveDynamicBackgroundColor('#f5f5f5', true)).toBe('#0a0a0a');
    expect(sitePalette.resolveDynamicBackgroundColor('rgb(245, 245, 245)', true)).toBe('#0a0a0a');
    expect(sitePalette.resolveDynamicBackgroundColor('hsl(0, 0%, 96%)', true)).toBe('#0a0a0a');
  });

  test('leaves dark dynamic tones untouched when force dark mode is on', () => {
    expect(sitePalette.resolveDynamicBackgroundColor('#101118', true)).toBe('#101118');
    expect(sitePalette.resolveDynamicBackgroundColor('#1a73e8', true)).toBe('#1a73e8');
    expect(sitePalette.resolveDynamicBackgroundColor('#ffffff', false)).toBe('#ffffff');
  });

  test('supports following the system colour scheme', () => {
    expect(forceDarkMode.resolveForceDarkEnabled('system', true)).toBe(true);
    expect(forceDarkMode.resolveForceDarkEnabled('system', false)).toBe(false);
    expect(sitePalette.resolveDynamicBackgroundColor('#f5f5f5', { forceDarkMode: 'system', systemDark: true }))
      .toBe('#0a0a0a');
    expect(sitePalette.resolveDynamicBackgroundColor('#f5f5f5', { forceDarkMode: 'system', systemDark: false }))
      .toBe('#f5f5f5');
  });
});

describe('System pages, popups and startup follow the same rule', () => {
  test('system-page tint payload turns a bright tone dark under force dark', () => {
    expect(buildTintPayload('#f0f0f0', true, true)).toEqual({
      enabled: true,
      color: '#0f0f0f',
      isLight: false
    });
    expect(buildTintPayload('#f0f0f0', true, { forceDarkMode: 'system', systemDark: true })).toEqual({
      enabled: true,
      color: '#0f0f0f',
      isLight: false
    });
    expect(buildTintPayload('#f0f0f0', true, { forceDarkMode: 'system', systemDark: false }).isLight).toBe(true);
  });

  test('popup chrome uses the dark filtered tone and palette under force dark', () => {
    const theme = buildPopupTheme({
      color: '#f5f5f5',
      dynamicBackground: true,
      forceDarkMode: true
    });
    expect(theme.dynamic).toBe(true);
    expect(theme.isLight).toBe(false);
    expect(theme.tokens['--bg-darkest']).toBe('#0a0a0a');
    expect(theme.tokens['--popup-chrome-bg']).toBe('#0a0a0a');
    expect(theme.tokens['--popup-chrome-text']).toBe('#ffffff');
    expect(theme.palette['--nb-popup-bg']).toBeTruthy();
    expect(popupWindowBackground({ color: '#f5f5f5', dynamicBackground: true, forceDarkMode: true }))
      .toBe('#0a0a0a');

    const offTheme = buildPopupTheme({ color: '#f5f5f5', dynamicBackground: false, forceDarkMode: true });
    expect(offTheme.dynamic).toBe(false);
    expect(offTheme.tokens['--bg-darkest']).toBe('#171720');
  });

  test('startup and loading screen uses the force dark background treatment only when enabled', () => {
    const dark = getStartupHtml('', '1.0.0', { forceDarkMode: true });
    expect(dark).toMatch(/<html[^>]*data-nb-force-dark="true"/);
    expect(dark).toContain('filter: invert(1) hue-rotate(180deg)');
    expect(dark).toContain('background-color: #ffffff');

    const normal = getStartupHtml('', '1.0.0');
    expect(normal).not.toMatch(/<html[^>]*data-nb-force-dark/);
  });

  test('main process and shared page scripts wire the force dark state through', () => {
    const main = read('napture/main.js');
    expect(main).toContain('function isForceDarkModeActive()');
    expect(main).toContain('sitePalette.resolveDynamicBackgroundColor(color, isForceDarkModeActive())');
    expect(main).toContain('buildTintPayload(resolveSystemPageTint(win), dynamicEnabled, isForceDarkModeActive())');
    expect(main).toContain('forceDarkMode: isForceDarkModeActive()');
    expect(main).toContain('refreshPopupChromeBackgrounds()');
    expect(main).toContain('notifyAllSystemPageTints()');

    const sharedUi = read('napture/src/components/shared-ui.js');
    const pagesSharedUi = read('napture/pages/shared-ui.js');
    expect(sharedUi).toContain("data.key === 'forceDarkMode'");
    expect(pagesSharedUi).toContain("data.key === 'forceDarkMode'");
  });
});

describe('Chrome renderer dynamic background with force dark mode', () => {
  let renderer;

  beforeEach(() => {
    jest.resetModules();
    renderer = loadRendererFixture();
  });

  function chromeTone() {
    return document.documentElement.style.getPropertyValue('--bg-darkest');
  }

  test('turns a bright website tone dark when force dark mode is toggled on and restores it off', () => {
    const siteId = renderer.createTab('https://example.com/', true);
    renderer.switchTab(siteId);
    sendThemeColor({ tabId: siteId, color: '#f5f5f5' });

    expect(chromeTone()).toBe('#f5f5f5');
    expect(document.body.classList.contains('has-light-theme')).toBe(true);

    setRendererSetting('forceDarkMode', true);
    expect(chromeTone()).toBe('#0a0a0a');
    expect(document.body.classList.contains('has-light-theme')).toBe(false);
    expect(document.body.classList.contains('has-custom-theme')).toBe(true);

    setRendererSetting('forceDarkMode', false);
    expect(chromeTone()).toBe('#f5f5f5');
    expect(document.body.classList.contains('has-light-theme')).toBe(true);
  });

  test('keeps a dark website tone unchanged under force dark mode', () => {
    const siteId = renderer.createTab('https://example.com/', true);
    renderer.switchTab(siteId);
    sendThemeColor({ tabId: siteId, color: '#101118' });

    setRendererSetting('forceDarkMode', true);
    expect(chromeTone()).toBe('#101118');
    expect(document.body.classList.contains('has-light-theme')).toBe(false);
  });

  test('darkens the system-page fallback tint when force dark mode is on', () => {
    const siteId = renderer.createTab('https://example.com/', true);
    renderer.switchTab(siteId);
    sendThemeColor({ tabId: siteId, color: '#f5f5f5' });
    setRendererSetting('forceDarkMode', true);

    const settingsId = renderer.createTab('napture://settings', true);
    renderer.switchTab(settingsId);

    expect(document.body.classList.contains('is-system-page-tab')).toBe(true);
    expect(chromeTone()).toBe('#0a0a0a');
    expect(document.body.classList.contains('has-light-theme')).toBe(false);
  });

  test('new tab and neutral surfaces stay dark under force dark mode', () => {
    setRendererSetting('forceDarkMode', true);
    const welcomeId = renderer.createTab('napture://welcome', true);
    renderer.switchTab(welcomeId);

    expect(document.body.classList.contains('has-custom-theme')).toBe(false);
    expect(document.body.classList.contains('has-light-theme')).toBe(false);
    expect(chromeTone()).toBe('#171720');
  });
});
