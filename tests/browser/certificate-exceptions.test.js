const fs = require('fs');
const path = require('path');

const { createCertificateExceptions, parseWebUrl } = require('../../napture/main/certificate-exceptions');
const registerPrivacyIpc = require('../../napture/main/ipc/privacy');

function createHarness(options = {}) {
  const handlers = new Map();
  const certificateExceptions = createCertificateExceptions(options);
  registerPrivacyIpc({
    ipcMain: { handle: (name, fn) => handlers.set(name, fn) },
    certificateExceptions,
    clearAllHistory: jest.fn(),
    containerStore: { getContainers: () => [] },
    saveDownloadHistory: jest.fn(),
    setDownloadHistory: jest.fn(),
    syncEngine: null
  });

  const allow = (senderId, targetUrl) => {
    const handler = handlers.get('allow-certificate-error');
    return handler({ sender: { id: senderId } }, targetUrl);
  };

  return { certificateExceptions, allow };
}

describe('certificate exception URLs', () => {
  it('accepts only plain http and https URLs', () => {
    expect(parseWebUrl('https://example.com/login').hostname).toBe('example.com');
    expect(parseWebUrl('http://example.com:8080/').hostname).toBe('example.com');

    expect(parseWebUrl('javascript:alert(1)')).toBeNull();
    expect(parseWebUrl('data:text/html,<h1>x</h1>')).toBeNull();
    expect(parseWebUrl('file:///etc/passwd')).toBeNull();
    expect(parseWebUrl('napture://welcome')).toBeNull();
    expect(parseWebUrl('ftp://example.com/')).toBeNull();
    expect(parseWebUrl('')).toBeNull();
    expect(parseWebUrl(null)).toBeNull();
    expect(parseWebUrl(42)).toBeNull();
    expect(parseWebUrl('https://user:pass@example.com/')).toBeNull();
  });
});

describe('certificate exceptions last for one navigation', () => {
  it('refuses a grant when no certificate failure was recorded', () => {
    const { certificateExceptions } = createHarness();

    expect(certificateExceptions.grantForSender(1, 'https://bad.example/')).toBe(false);
    expect(certificateExceptions.hasGrant(1)).toBe(false);
  });

  it('records a failure and allows exactly one later navigation to that host', () => {
    const { certificateExceptions } = createHarness();

    expect(certificateExceptions.recordFailure(1, 'https://bad.example/login')).toBe(true);
    expect(certificateExceptions.grantForSender(1, 'https://bad.example/login')).toBe(true);

    expect(certificateExceptions.allowOnce(1, 'https://bad.example/login')).toBe(true);
    expect(certificateExceptions.hasGrant(1)).toBe(false);
    // The next certificate error is denied again, so the warning comes back.
    expect(certificateExceptions.allowOnce(1, 'https://bad.example/login')).toBe(false);
  });

  it('rejects a grant for a different hostname than the one that failed', () => {
    const { certificateExceptions } = createHarness();
    certificateExceptions.recordFailure(1, 'https://bad.example/');

    expect(certificateExceptions.grantForSender(1, 'https://other.example/')).toBe(false);
    expect(certificateExceptions.hasGrant(1)).toBe(false);
  });

  it('rejects non-web targets even after a real failure', () => {
    const { certificateExceptions } = createHarness();
    certificateExceptions.recordFailure(1, 'https://bad.example/');

    for (const target of [
      'javascript:alert(1)',
      'data:text/html,hello',
      'file:///etc/passwd',
      'napture://error/network',
      'not a url',
      ''
    ]) {
      expect(certificateExceptions.grantForSender(1, target)).toBe(false);
    }
    expect(certificateExceptions.hasGrant(1)).toBe(false);
  });

  it('keeps failures and grants per tab', () => {
    const { certificateExceptions } = createHarness();
    certificateExceptions.recordFailure(1, 'https://bad.example/');

    expect(certificateExceptions.grantForSender(2, 'https://bad.example/')).toBe(false);
    expect(certificateExceptions.grantForSender(1, 'https://bad.example/')).toBe(true);
    expect(certificateExceptions.allowOnce(2, 'https://bad.example/')).toBe(false);
    expect(certificateExceptions.allowOnce(1, 'https://bad.example/')).toBe(true);
  });

  it('does not allow a grant to be used for another host', () => {
    const { certificateExceptions } = createHarness();
    certificateExceptions.recordFailure(1, 'https://bad.example/');
    certificateExceptions.grantForSender(1, 'https://bad.example/');

    expect(certificateExceptions.allowOnce(1, 'https://other.example/')).toBe(false);
    // The mismatched attempt does not spend the grant for the right host.
    expect(certificateExceptions.allowOnce(1, 'https://bad.example/')).toBe(true);
  });

  it('drops an old failure and an unused grant', () => {
    let clock = 1000;
    const { certificateExceptions } = createHarness({ now: () => clock, failureTtlMs: 5000, grantTtlMs: 5000 });

    certificateExceptions.recordFailure(1, 'https://bad.example/');
    clock += 5001;
    expect(certificateExceptions.grantForSender(1, 'https://bad.example/')).toBe(false);

    clock += 1;
    certificateExceptions.recordFailure(1, 'https://bad.example/');
    certificateExceptions.grantForSender(1, 'https://bad.example/');
    clock += 5001;
    expect(certificateExceptions.allowOnce(1, 'https://bad.example/')).toBe(false);
  });

  it('never keeps an exception after it is used', () => {
    const { certificateExceptions } = createHarness();
    certificateExceptions.recordFailure(7, 'https://bad.example/');
    certificateExceptions.grantForSender(7, 'https://bad.example/');
    certificateExceptions.allowOnce(7, 'https://bad.example/');

    expect(certificateExceptions.hasFailure(7)).toBe(false);
    expect(certificateExceptions.hasGrant(7)).toBe(false);
  });
});

describe('allow-certificate-error IPC', () => {
  it('grants through the IPC only for the recorded request', () => {
    const { certificateExceptions, allow } = createHarness();
    certificateExceptions.recordFailure(1, 'https://bad.example/');

    expect(allow(1, 'https://bad.example/')).toBe(true);
    expect(allow(1, 'https://bad.example/')).toBe(false);
    expect(certificateExceptions.allowOnce(1, 'https://bad.example/')).toBe(true);
  });

  it('rejects a page-supplied URL for a host that never failed', () => {
    const { allow } = createHarness();

    expect(allow(1, 'https://example.com/')).toBe(false);
    expect(allow(1, 'javascript:alert(1)')).toBe(false);
  });

  it('rejects events without a numeric sender id', () => {
    const { certificateExceptions } = createHarness();
    const handlers = new Map();
    registerPrivacyIpc({
      ipcMain: { handle: (name, fn) => handlers.set(name, fn) },
      certificateExceptions,
      clearAllHistory: jest.fn(),
      containerStore: { getContainers: () => [] },
      saveDownloadHistory: jest.fn(),
      setDownloadHistory: jest.fn(),
      syncEngine: null
    });
    const handler = handlers.get('allow-certificate-error');
    certificateExceptions.recordFailure(1, 'https://bad.example/');

    expect(handler({}, 'https://bad.example/')).toBe(false);
    expect(handler({ sender: {} }, 'https://bad.example/')).toBe(false);
  });
});

describe('main process wiring', () => {
  const mainSource = fs.readFileSync(path.join(__dirname, '../../napture/main.js'), 'utf8')
    + fs.readFileSync(path.join(__dirname, '../../napture/main/ipc/privacy.js'), 'utf8');

  it('uses the one-navigation exceptions instead of an open-ended allow list', () => {
    expect(mainSource).toContain('createCertificateExceptions()');
    expect(mainSource).toContain('certificateExceptions.allowOnce(');
    expect(mainSource).toContain('certificateExceptions.recordFailure(webContents.id, validatedURL)');
    expect(mainSource).not.toContain('allowedCertificateOrigins');
  });

  it('records failures only from the main-frame navigation failure path', () => {
    const mainOnly = fs.readFileSync(path.join(__dirname, '../../napture/main.js'), 'utf8');
    const recordCalls = mainOnly.match(/certificateExceptions\.recordFailure\(/g) || [];

    expect(recordCalls).toHaveLength(1);
    expect(mainOnly.indexOf('certificateFailure')).toBeGreaterThan(-1);
  });
});
