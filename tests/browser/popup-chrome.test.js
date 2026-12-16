const fs = require('fs');
const path = require('path');
const {
  parseAddress,
  buildPopupTheme,
  popupWindowBackground
} = require('../../napture/popup-chrome-theme');
const {
  POPUP_TOOLBAR_HEIGHT,
  POPUP_PAGE_RADIUS,
  POPUP_POPOVER_EXTRA_HEIGHT,
  popupToolbarBounds,
  popupPageBounds
} = require('../../napture/main/popup-chrome');

const root = path.resolve(__dirname, '../..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

describe('popup mini toolbar address', () => {
  test('keeps the real host and path visible for secure pages', () => {
    const url = 'https://accounts.google.com/o/oauth2/v2/auth?client_id=123#frag';
    const address = parseAddress(url);
    expect(address.url).toBe(url);
    expect(address.host).toBe('accounts.google.com');
    expect(address.hostname).toBe('accounts.google.com');
    expect(address.path).toBe('/o/oauth2/v2/auth?client_id=123#frag');
    expect(address.secure).toBe(true);
    expect(address.tone).toBe('secure');
    expect(address.icon).toBe('lock');
    expect(address.labelKey).toBe('security_secure_https');
  });

  test('keeps the port and hides credentials from the visible host', () => {
    const address = parseAddress('https://user:secret@example.com:8443/login?next=%2F');
    expect(address.host).toBe('example.com:8443');
    expect(address.hostname).toBe('example.com');
    expect(address.port).toBe('8443');
    expect(address.host).not.toContain('secret');
    expect(address.path).toBe('/login?next=%2F');
  });

  test('marks an http sign-in page as not secure', () => {
    const address = parseAddress('http://example.com/signin');
    expect(address.host).toBe('example.com');
    expect(address.secure).toBe(false);
    expect(address.isHttp).toBe(true);
    expect(address.tone).toBe('insecure');
    expect(address.icon).toBe('warning');
    expect(address.labelKey).toBe('security_not_secure_http');
  });

  test('falls back to the blank site for about:blank and empty URLs', () => {
    expect(parseAddress('about:blank').host).toBe('about:blank');
    expect(parseAddress('about:blank').kind).toBe('blank');
    expect(parseAddress('').host).toBe('');
    expect(parseAddress('').labelKey).toBe('site_information');
  });
});

describe('popup mini toolbar theme', () => {
  test('uses the page tone in a dark theme', () => {
    const theme = buildPopupTheme({ color: '#101118', dynamicBackground: true });
    expect(theme.dynamic).toBe(true);
    expect(theme.isLight).toBe(false);
    expect(theme.hasCustomTheme).toBe(true);
    expect(theme.tokens['--bg-darkest']).toBe('#101118');
    expect(theme.tokens['--popup-chrome-bg']).toBe('#101118');
    expect(theme.tokens['--popup-chrome-text']).toBe('#ffffff');
    expect(theme.tokens['--popup-chrome-address-bg']).toBe('rgba(255, 255, 255, 0.05)');
    expect(theme.palette['--nb-popup-bg']).toBeTruthy();
    expect(popupWindowBackground({ color: '#101118', dynamicBackground: true })).toBe('#101118');
  });

  test('switches to the light theme for a light page tone', () => {
    const theme = buildPopupTheme({ color: '#f5f5f5', dynamicBackground: true });
    expect(theme.dynamic).toBe(true);
    expect(theme.isLight).toBe(true);
    expect(theme.tokens['--bg-darkest']).toBe('#f5f5f5');
    expect(theme.tokens['--popup-chrome-text']).not.toBe('#ffffff');
    expect(theme.tokens['--popup-chrome-address-bg']).toBe('rgba(255, 255, 255, 0.55)');
    expect(theme.tokens['--nb-popup-bg']).toBeUndefined();
    expect(theme.palette['--nb-popup-bg']).toBeTruthy();
  });

  test('falls back to the neutral surface when dynamic backgrounds are off', () => {
    const theme = buildPopupTheme({ color: '#f5f5f5', dynamicBackground: false });
    expect(theme.dynamic).toBe(false);
    expect(theme.isLight).toBe(false);
    expect(theme.hasCustomTheme).toBe(false);
    expect(theme.palette).toBeNull();
    expect(theme.tokens['--popup-chrome-bg']).toBe('#171720');
    expect(popupWindowBackground({ color: '#f5f5f5', dynamicBackground: false })).toBe('#171720');
  });

  test('falls back to the neutral surface when the page reports no tone', () => {
    const theme = buildPopupTheme({ color: null, dynamicBackground: true });
    expect(theme.dynamic).toBe(false);
    expect(theme.tokens['--bg-darkest']).toBe('#171720');
  });
});

describe('popup mini toolbar layout', () => {
  test('places the slim toolbar at the top and the page below it', () => {
    const content = { x: 0, y: 0, width: 600, height: 700 };
    expect(popupToolbarBounds(content, false)).toEqual({
      x: 0,
      y: 0,
      width: 600,
      height: POPUP_TOOLBAR_HEIGHT
    });
    expect(popupPageBounds(content)).toEqual({
      x: 4,
      y: POPUP_TOOLBAR_HEIGHT + 4,
      width: 584,
      height: 700 - POPUP_TOOLBAR_HEIGHT - 4 - 12
    });
    expect(POPUP_PAGE_RADIUS).toBe(12);
  });

  test('lets the toolbar view extend for the site-information card', () => {
    const content = { x: 0, y: 0, width: 600, height: 700 };
    expect(popupToolbarBounds(content, true).height).toBe(POPUP_TOOLBAR_HEIGHT + POPUP_POPOVER_EXTRA_HEIGHT);
    expect(popupToolbarBounds({ width: 600, height: 150 }, true).height).toBe(150);
  });
});

describe('popup mini toolbar files', () => {
  const html = read('napture/renderer/popup-chrome.html');
  const css = read('napture/renderer/popup-chrome.css');
  const renderer = read('napture/renderer/popup-chrome.js');
  const preload = read('napture/popup-chrome-preload.js');
  const main = read('napture/main.js');

  test('renders only the mini toolbar controls and the real site address', () => {
    expect(html).toContain('Content-Security-Policy');
    expect(html).toContain('../styles/design-system.css');
    expect(html).toContain('popup-chrome.css');
    expect(html).toContain('id="popup-back"');
    expect(html).toContain('id="popup-forward"');
    expect(html).toContain('id="popup-reload"');
    expect(html).toContain('id="popup-security"');
    expect(html).toContain('id="popup-address-host"');
    expect(html).toContain('id="popup-address-path"');
    expect(html).toContain('id="popup-security-card"');
    expect(html).toContain('id="popup-security-status"');
    expect(html).toContain('id="popup-security-url"');
    expect(html).toContain('popup-chrome-theme.js');
    expect(html).toContain('site-palette.js');
    expect(html).not.toMatch(/download|bookmark|three[- ]dot|page-actions|address-input/i);
  });

  test('styles the toolbar with the dynamic background in light and dark themes', () => {
    expect(css).toContain('var(--popup-chrome-bg');
    expect(css).toContain('var(--popup-chrome-address-bg');
    expect(css).toContain('body.has-light-theme');
    expect(css).toContain('body.is-loading #popup-reload .popup-reload-icon');
    expect(css).toContain('popup-security[data-security="secure"]');
    expect(css).toContain('-webkit-app-region: drag;');
    expect(css).toContain('-webkit-app-region: no-drag;');
    expect(css).not.toMatch(/download|bookmark|three[- ]dot|page-actions/i);
  });

  test('wires navigation, security info, window controls and theme updates', () => {
    expect(renderer).toContain('themeApi.parseAddress');
    expect(renderer).toContain('themeApi.buildPopupTheme');
    expect(renderer).toContain('api.action(\'back\')');
    expect(renderer).toContain('api.action(\'forward\')');
    expect(renderer).toContain('api.action(\'reload\')');
    expect(renderer).toContain('api.action(\'minimize\')');
    expect(renderer).toContain('api.action(\'close\')');
    expect(renderer).toContain('setSecurityOpen');
    expect(renderer).toContain('applyTheme');
    expect(preload).toContain("exposeInMainWorld('napturePopupChrome'");
    expect(preload).toContain("'popup-chrome:init'");
    expect(preload).toContain("'popup-chrome:state'");
    expect(preload).toContain("'popup-chrome:action'");
    expect(preload).toContain("'popup-chrome:popover'");
  });

  test('matches popup view backgrounds and resizes without repaint churn', () => {
    expect(main).toContain('function setPopupChromeViewBackground(view, color)');
    expect(main).toContain('function updatePopupChromeBackground(record)');
    expect(main).toContain('setPopupChromeViewBackground(record.pageView, background);');
    expect(main).toContain("setPopupChromeViewBackground(record.toolbarView, record.popoverOpen ? '#00000000' : background);");
    expect(main).toContain('setPopupChromeViewBackground(pageView, POPUP_FALLBACK_BACKGROUND);');
    expect(main).toContain('setPopupChromeViewBackground(toolbarView, POPUP_FALLBACK_BACKGROUND);');
    expect(main).not.toContain("toolbarView.setBackgroundColor('#00000000');");
    expect(main).toContain('function popupChromeLayoutKey(record, contentBounds)');
    expect(main).toContain('function layoutPopupChromeWindow(record, options = {})');
    expect(main).toContain('popupChromeLayoutKey(record, contentBounds)');
    expect(main).toContain('function wirePopupChromeMoveSync(record)');
    expect(main).toContain('layoutPopupChromeWindow(record, { skipIfUnchanged: true });');
    expect(main).toContain("win.on('move', sync);");
    expect(main).toContain("win.on('moved', sync);");
    expect(main).toContain("win.on('restore', sync);");
    expect(main).not.toContain('function invalidatePopupChromeViews(record)');
    expect(main).not.toContain('function schedulePopupChromeLayout(record)');
    expect(main).not.toContain('contents.invalidate();');
    expect(main).not.toContain('layoutTimer');
    expect(main).not.toContain('moveSettleTimer');
  });

  test('creates the popup shell window with the toolbar and page views', () => {
    expect(main).toContain('createWindow: (options) => createChromePopupWindow(options, details, sourceContainerId, tabId)');
    expect(main).toContain('new BaseWindow({');
    expect(main).toContain('new WebContentsView({ webContents: source.webContents })');
    expect(main).toContain("path.join(__dirname, 'popup-chrome-preload.js')");
    expect(main).toContain("path.join(__dirname, 'renderer', 'popup-chrome.html')");
    expect(main).toContain('popupToolbarBounds(contentBounds, record.popoverOpen)');
    expect(main).toContain('popupPageBounds(contentBounds)');
    expect(main).toContain('pageView.setBorderRadius(POPUP_PAGE_RADIUS)');
    expect(main).toContain('watchExternalProtocols(pageContents, () => win);');
    expect(main).toContain('addViewWindowResolver((contents) => {');
    expect(main).toContain("ipcMain.on('popup-chrome:init'");
    expect(main).toContain("ipcMain.on('popup-chrome:action'");
    expect(main).toContain("ipcMain.on('popup-chrome:popover'");
    expect(main).toContain('updatePopupChromeBackground(record);');
    expect(main).toContain('win.on(\'resize\', () => layoutPopupChromeWindow(record));');
    expect(main).toContain('wirePopupChromeMoveSync(record);');
    expect(main).toContain('extractPopupChromeTheme(record);');
    const optionsStart = main.indexOf('function popupWindowOptions(');
    const optionsSource = main.slice(optionsStart, main.indexOf('\n}\n', optionsStart) + 3);
    expect(optionsSource).toContain('frame: false');
    expect(optionsSource).toContain('backgroundColor: POPUP_FALLBACK_BACKGROUND');
  });
});
