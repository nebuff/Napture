/**
 * @jest-environment jsdom
 */
const { loadRendererFixture, sendThemeColor, sendTabNavigated } = require('./helpers/renderer-fixture');

function getChromeTone() {
  return document.documentElement.style.getPropertyValue('--bg-darkest');
}

// These fixtures run without a verified window material, so system pages use
// the original fallback: the last website tone. The material path is covered in
// window-material.test.js.
const SOLID_NEUTRAL_TONE = '#171720';

describe('System page chrome tint fallback', () => {
  let renderer;

  beforeEach(() => {
    jest.resetModules();
    renderer = loadRendererFixture();
  });

  it('keeps the last website tone while a system page is in front', () => {
    const siteId = renderer.createTab('https://example.com/', true);
    renderer.switchTab(siteId);
    sendThemeColor({ tabId: siteId, color: '#1a73e8' });

    const settingsId = renderer.createTab('napture://settings', true);
    renderer.switchTab(settingsId);

    expect(document.body.classList.contains('has-custom-theme')).toBe(true);
    expect(document.body.classList.contains('is-system-page-tab')).toBe(true);
    expect(getChromeTone()).toBe('#1a73e8');

    renderer.switchTab(siteId);
    expect(document.body.classList.contains('is-system-page-tab')).toBe(false);
    expect(getChromeTone()).toBe('#1a73e8');
  });

  it('drops the tone on a new tab and uses the solid neutral canvas', () => {
    const siteId = renderer.createTab('https://example.com/', true);
    renderer.switchTab(siteId);
    sendThemeColor({ tabId: siteId, color: '#1a73e8' });

    const welcomeId = renderer.createTab('napture://welcome', true);
    renderer.switchTab(welcomeId);
    expect(document.body.classList.contains('has-custom-theme')).toBe(false);
    expect(document.body.classList.contains('is-system-page-tab')).toBe(false);
    expect(getChromeTone()).toBe(SOLID_NEUTRAL_TONE);

    const settingsId = renderer.createTab('napture://settings', true);
    renderer.switchTab(settingsId);
    // The new tab reset the fallback tone, so the system page stays neutral.
    expect(getChromeTone()).toBe(SOLID_NEUTRAL_TONE);
  });

  it('treats About as a system page', () => {
    const siteId = renderer.createTab('https://example.com/', true);
    renderer.switchTab(siteId);
    sendThemeColor({ tabId: siteId, color: '#1a73e8' });

    const aboutId = renderer.createTab('napture://about/', true);
    renderer.switchTab(aboutId);

    expect(document.body.classList.contains('is-system-page-tab')).toBe(true);
    expect(getChromeTone()).toBe('#1a73e8');
  });

  it('keeps the tone when the website navigates to a system page in place', () => {
    const siteId = renderer.createTab('https://example.com/', true);
    renderer.switchTab(siteId);
    sendThemeColor({ tabId: siteId, color: '#1a73e8' });

    sendTabNavigated({ tabId: siteId, url: 'napture://history', title: 'History' });

    expect(document.body.classList.contains('is-system-page-tab')).toBe(true);
    expect(getChromeTone()).toBe('#1a73e8');
  });
});
