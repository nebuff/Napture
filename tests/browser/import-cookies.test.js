const fs = require('fs');
const path = require('path');
const { buildImportedCookieDetails } = require('../../napture/main/ipc/import');

describe('Imported cookie domain handling', () => {
  const base = {
    url: 'https://example.com/',
    name: 'session',
    value: 'abc',
    path: '/',
    secure: true,
    httpOnly: true,
    sameSite: 'lax'
  };

  it('imports a host-only cookie without a domain attribute', () => {
    const details = buildImportedCookieDetails({ ...base, host: 'example.com' });
    expect(details.domain).toBeUndefined();
    expect('domain' in details).toBe(false);
    expect(details.url).toBe('https://example.com/');
    expect(details.name).toBe('session');
  });

  it('imports a host-only subdomain cookie without a domain attribute', () => {
    const details = buildImportedCookieDetails({ ...base, host: 'app.example.com' });
    expect('domain' in details).toBe(false);
  });

  it('keeps a domain cookie as a domain cookie', () => {
    const details = buildImportedCookieDetails({ ...base, host: '.example.com' });
    expect(details.domain).toBe('.example.com');
  });

  it('uses the cookie builder for Chromium and Firefox imports', () => {
    const src = fs.readFileSync(path.join(__dirname, '../../napture/main/ipc/import.js'), 'utf8');
    expect(src).toContain('const details = buildImportedCookieDetails({');
    expect(src).not.toMatch(/domain:\s*String\((?:host|row\.host)\)/);
  });
});
