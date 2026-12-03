'use strict';

const fs = require('fs');
const path = require('path');
const {
  parseExternalProtocol,
  getScheme,
  BLOCKED_SCHEMES,
  WEB_SCHEMES
} = require('../../napture/external-protocols');
const i18n = require('../../napture/i18n');

const mainSource = fs.readFileSync(path.join(__dirname, '../../napture/main.js'), 'utf8');

describe('external protocols', () => {
  test('recognizes a desktop-client login callback', () => {
    expect(parseExternalProtocol('riotclient://login?code=abc&state=xyz')).toEqual({
      scheme: 'riotclient',
      url: 'riotclient://login?code=abc&state=xyz'
    });
  });

  test('recognizes other application schemes', () => {
    expect(parseExternalProtocol('steam://run/1234')).toEqual({ scheme: 'steam', url: 'steam://run/1234' });
    expect(parseExternalProtocol('slack://open')).toEqual({ scheme: 'slack', url: 'slack://open' });
    expect(parseExternalProtocol('mailto:user@example.com')).toEqual({ scheme: 'mailto', url: 'mailto:user@example.com' });
    expect(parseExternalProtocol('tel:+15550100')).toEqual({ scheme: 'tel', url: 'tel:+15550100' });
    expect(parseExternalProtocol('sms:+15550100')).toEqual({ scheme: 'sms', url: 'sms:+15550100' });
  });

  test('keeps web pages inside the browser', () => {
    expect(WEB_SCHEMES.has('http')).toBe(true);
    expect(WEB_SCHEMES.has('https')).toBe(true);
    expect(parseExternalProtocol('https://example.com/callback?code=1')).toBeNull();
    expect(parseExternalProtocol('http://127.0.0.1:49152/callback?code=1')).toBeNull();
    expect(parseExternalProtocol('http://[::1]:49152/callback?code=1')).toBeNull();
  });

  test('never hands executable or internal schemes to the OS', () => {
    const schemes = [
      'about', 'blob', 'chrome', 'chrome-extension', 'data', 'devtools',
      'file', 'filesystem', 'javascript', 'napture', 'ne', 'vbscript',
      'view-source', 'ws', 'wss'
    ];
    for (const scheme of schemes) {
      expect(BLOCKED_SCHEMES.has(scheme)).toBe(true);
      expect(parseExternalProtocol(`${scheme}:payload`)).toBeNull();
    }
    expect(parseExternalProtocol('javascript:alert(1)')).toBeNull();
    expect(parseExternalProtocol('file:///etc/passwd')).toBeNull();
  });

  test('rejects malformed input', () => {
    expect(parseExternalProtocol('')).toBeNull();
    expect(parseExternalProtocol(null)).toBeNull();
    expect(parseExternalProtocol('   ')).toBeNull();
    expect(parseExternalProtocol('not a url')).toBeNull();
    expect(getScheme('https://example.com')).toBe('https');
    expect(getScheme('riotclient://login')).toBe('riotclient');
    expect(getScheme(42)).toBe('');
  });

  test('main process hands navigations to the OS after confirmation', () => {
    expect(mainSource).toContain("const externalProtocols = require('./external-protocols');");
    expect(mainSource).toContain('watchExternalProtocols(webContents, () => getTargetWin() || win);');
    expect(mainSource).toContain('watchExternalProtocols(childWindow.webContents, () => childWindow);');
    expect(mainSource).toContain("contents.on('will-navigate', handler);");
    expect(mainSource).toContain("contents.on('will-redirect', handler);");
    expect(mainSource).toContain("if (externalProtocols.parseExternalProtocol(details.url)) {");
    expect(mainSource).toContain('await shell.openExternal(protocol.url);');
    expect(mainSource).toContain('await dialog.showMessageBox(');
    expect(mainSource).toContain("const externalProtocol = externalProtocols.parseExternalProtocol(validatedURL);");
  });

  test('loopback callbacks are never upgraded to https', () => {
    expect(mainSource).toContain("h !== '[::1]'");
    expect(mainSource).toContain("h !== '::1'");
  });

  test('the confirmation dialog is localized', () => {
    expect(i18n.t('external_protocol_open')).toBe('Open');
    expect(i18n.t('external_protocol_cancel')).toBe('Cancel');
    expect(i18n.tr('external_protocol_message', { scheme: 'riotclient' })).toContain('riotclient');
  });
});
