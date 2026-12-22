/**
 * @jest-environment jsdom
 */
const fs = require('fs');
const path = require('path');
const {
  detectWindowMaterial,
  getWindowMaterialOptions,
  getWindowMaterialThemeSource,
  shouldAttemptX11Blur
} = require('../../napture/window-material');
const {
  loadRendererFixture,
  sendThemeColor,
  sendWindowMaterialChanged
} = require('./helpers/renderer-fixture');

const ROOT = path.join(__dirname, '..', '..');

function detectLinux(overrides = {}) {
  return detectWindowMaterial({
    platform: 'linux',
    release: '6.8.0',
    env: { DISPLAY: ':0', XDG_CURRENT_DESKTOP: 'KDE' },
    fileExists: () => true,
    readdir: () => [],
    homeDir: '/home/tester',
    execFileSync: () => 'Currently Active Effects:\nblur\n',
    ...overrides
  });
}

describe('Window material detection', () => {
  it('uses Windows 11 Acrylic only on Windows 11', () => {
    expect(detectWindowMaterial({ platform: 'win32', release: '10.0.22621' })).toMatchObject({
      enabled: true,
      mode: 'acrylic'
    });
    expect(detectWindowMaterial({ platform: 'win32', release: '10.0.19045' })).toMatchObject({
      enabled: false,
      mode: 'solid',
      reason: 'windows-before-11'
    });
    expect(getWindowMaterialOptions(detectWindowMaterial({ platform: 'win32', release: '10.0.22621' })))
      .toEqual({ backgroundColor: '#00000000', backgroundMaterial: 'acrylic' });
  });

  it('uses macOS vibrancy', () => {
    const support = detectWindowMaterial({ platform: 'darwin', release: '24.0.0' });
    expect(support).toMatchObject({ enabled: true, mode: 'vibrancy' });
    expect(getWindowMaterialOptions(support)).toMatchObject({
      backgroundColor: '#00000000',
      transparent: true,
      vibrancy: 'under-window',
      visualEffectState: 'active'
    });
    expect(getWindowMaterialThemeSource(support)).toBe('dark');
  });

  it('keeps the system native theme on other window materials', () => {
    expect(getWindowMaterialThemeSource(detectLinux())).toBe('system');
    expect(getWindowMaterialThemeSource(detectWindowMaterial({ platform: 'win32', release: '10.0.22621' }))).toBe('system');
    expect(getWindowMaterialThemeSource(detectWindowMaterial({ platform: 'freebsd' }))).toBe('system');
  });

  it('enables KDE blur through X11 when xprop is available', () => {
    const support = detectLinux();
    expect(support).toMatchObject({ enabled: true, mode: 'kwin', reason: 'kde-kwin-x11' });
    expect(getWindowMaterialOptions(support)).toEqual({
      backgroundColor: '#00000000',
      transparent: true
    });
    expect(shouldAttemptX11Blur(support, { DISPLAY: ':0' })).toBe(true);
  });

  it('uses XWayland for KDE Wayland blur', () => {
    const env = {
      WAYLAND_DISPLAY: 'wayland-0',
      DISPLAY: ':0',
      XDG_CURRENT_DESKTOP: 'KDE'
    };
    const support = detectLinux({ env });
    expect(support).toMatchObject({
      enabled: true,
      mode: 'kwin',
      reason: 'kde-kwin-xwayland'
    });
    expect(shouldAttemptX11Blur(support, { ...env, NAPTURE_OZONE_PLATFORM: 'x11' })).toBe(true);
    expect(shouldAttemptX11Blur(support, { ...env, NAPTURE_OZONE_PLATFORM: 'wayland' })).toBe(false);
  });

  it('reverts KDE when xprop is missing', () => {
    const support = detectLinux({ fileExists: () => false });
    expect(support).toMatchObject({
      enabled: false,
      mode: 'solid',
      reason: 'kde-no-blur-tool'
    });
    expect(getWindowMaterialOptions(support)).toEqual({ backgroundColor: '#171720' });
  });

  it('reverts KDE Wayland when XWayland is unavailable', () => {
    const support = detectLinux({
      env: { WAYLAND_DISPLAY: 'wayland-0', XDG_CURRENT_DESKTOP: 'KDE' }
    });
    expect(support).toMatchObject({
      enabled: false,
      mode: 'solid',
      reason: 'kde-wayland-no-xwayland'
    });
    expect(getWindowMaterialOptions(support)).toEqual({ backgroundColor: '#171720' });
  });

  it('reverts KDE when the KWin blur effect is disabled', () => {
    const support = detectLinux({
      execFileSync: () => 'Currently Active Effects:\ncontrast\n'
    });
    expect(support).toMatchObject({
      enabled: false,
      mode: 'solid',
      reason: 'kde-blur-effect-off'
    });
    expect(getWindowMaterialOptions(support)).toEqual({ backgroundColor: '#171720' });
  });

  it('keeps KDE blur when the compositor query is unavailable', () => {
    const support = detectLinux({
      execFileSync: () => { throw new Error('no session bus'); }
    });
    expect(support).toMatchObject({ enabled: true, mode: 'kwin' });
  });

  it('enables GNOME only with the Blur My Shell extension', () => {
    const noCommand = () => { throw new Error('gnome-extensions unavailable'); };
    const withBlur = detectLinux({
      env: { DISPLAY: ':0', XDG_CURRENT_DESKTOP: 'GNOME' },
      readdir: () => ['blur-my-shell@aunetx'],
      execFileSync: noCommand
    });
    expect(withBlur).toMatchObject({ enabled: true, mode: 'gnome-blur-shell' });

    const withoutBlur = detectLinux({
      env: { DISPLAY: ':0', XDG_CURRENT_DESKTOP: 'GNOME' },
      readdir: () => ['dash-to-dock@micxgx.gmail.com'],
      execFileSync: noCommand
    });
    expect(withoutBlur).toMatchObject({
      enabled: false,
      mode: 'solid',
      reason: 'gnome-without-blur-shell'
    });
    expect(getWindowMaterialOptions(withoutBlur)).toEqual({ backgroundColor: '#171720' });
  });

  it('requires Blur My Shell to be enabled, not merely installed', () => {
    const env = { DISPLAY: ':0', XDG_CURRENT_DESKTOP: 'GNOME' };
    const disabled = detectLinux({
      env,
      readdir: () => ['blur-my-shell@aunetx'],
      execFileSync: () => 'dash-to-dock@micxgx.gmail.com\n'
    });
    expect(disabled).toMatchObject({ enabled: false, reason: 'gnome-without-blur-shell' });

    const enabled = detectLinux({
      env,
      readdir: () => [],
      execFileSync: () => 'blur-my-shell@aunetx\n'
    });
    expect(enabled).toMatchObject({ enabled: true, mode: 'gnome-blur-shell' });
  });

  it('falls back to the original colour on unsupported platforms and sessions', () => {
    expect(detectWindowMaterial({ platform: 'linux', env: {} })).toMatchObject({
      enabled: false,
      reason: 'no-display'
    });
    expect(detectLinux({ env: { DISPLAY: ':0', XDG_CURRENT_DESKTOP: 'XFCE' } })).toMatchObject({
      enabled: false,
      reason: 'unsupported-desktop'
    });
    expect(detectWindowMaterial({ platform: 'freebsd' })).toMatchObject({
      enabled: false,
      reason: 'unsupported-platform'
    });
  });
});

describe('Renderer material tint', () => {
  beforeEach(() => {
    jest.resetModules();
  });

  it('keeps a website tab on its exact page tone when the material is enabled', () => {
    const renderer = loadRendererFixture({ windowMaterialEnabled: true });
    const tabId = renderer.createTab('https://example.com/', true);
    renderer.switchTab(tabId);
    sendThemeColor({ tabId, color: '#1a73e8' });

    expect(document.documentElement.style.getPropertyValue('--bg-darkest')).toBe('#1a73e8');
    expect(document.body.classList.contains('is-material-background')).toBe(false);
  });

  it('uses the material canvas for the new tab and system pages', () => {
    const renderer = loadRendererFixture({ windowMaterialEnabled: true });

    const welcomeId = renderer.createTab('napture://welcome', true);
    renderer.switchTab(welcomeId);
    expect(document.documentElement.style.getPropertyValue('--bg-darkest'))
      .toBe('rgba(18, 19, 26, 0.76)');
    expect(document.body.classList.contains('is-material-background')).toBe(true);

    const settingsId = renderer.createTab('napture://settings/', true);
    renderer.switchTab(settingsId);
    expect(document.documentElement.style.getPropertyValue('--bg-darkest'))
      .toBe('rgba(18, 19, 26, 0.76)');
    expect(document.body.classList.contains('is-material-background')).toBe(true);
  });

  it('reverts the active system page to the solid canvas when the material fails', () => {
    const renderer = loadRendererFixture({ windowMaterialEnabled: true });
    const tabId = renderer.createTab('napture://settings/', true);
    renderer.switchTab(tabId);
    expect(document.documentElement.style.getPropertyValue('--bg-darkest'))
      .toBe('rgba(18, 19, 26, 0.76)');

    sendWindowMaterialChanged({ enabled: false });

    expect(document.documentElement.style.getPropertyValue('--bg-darkest')).toBe('#171720');
    expect(document.body.classList.contains('is-material-background')).toBe(false);
  });
});

describe('Chrome material CSS', () => {
  it('turns page cards and inputs into blurred glass surfaces', () => {
    const css = fs.readFileSync(path.join(ROOT, 'napture', 'styles', 'design-system.css'), 'utf8');
    expect(css).toContain('html.has-window-material[data-nb-surface="page"] .nb-card');
    expect(css).toContain('html.has-window-material[data-nb-surface="page"] .card-group');
    expect(css).toContain('--nb-bg-card: rgba(18, 19, 26, 0.52)');
    expect(css).toMatch(/html\.has-window-material\[data-nb-surface="page"\] \.nb-card[\s\S]*?backdrop-filter: blur\(20px\) saturate\(150%\)/);
  });

  it('drops the corner gradients and keeps one sheen for the material canvas', () => {
    ['userChrome.css', 'userContent.css'].forEach((file) => {
      const css = fs.readFileSync(path.join(ROOT, 'napture', 'newebx', 'chrome', file), 'utf8');
      expect(css).not.toContain('radial-gradient');
      expect(css).toMatch(/body\s*\{[^}]*background-image: none/s);
      expect(css).toMatch(/body\.is-material-background\s*\{[^}]*linear-gradient/s);
      expect(css).toMatch(/#app\s*\{[^}]*background-color: transparent/s);
      expect(css).toMatch(/#header-bar\s*\{[^}]*background-color: transparent/s);
      expect(css).toMatch(/#viewport-container\s*\{[^}]*background-color: transparent/s);
    });
  });
});
