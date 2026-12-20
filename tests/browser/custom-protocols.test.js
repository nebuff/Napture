jest.mock('electron', () => ({
  protocol: {
    registerSchemesAsPrivileged: jest.fn(),
    handle: jest.fn()
  },
  app: {
    getPath: jest.fn(() => require('os').tmpdir())
  }
}));

const fs = require('fs');
const path = require('path');
const {
  getRouteFromUrl,
  handleCustomProtocolRequest,
  setupProtocolHandlers
} = require('../../napture/protocol-handler');
const { getInlineScripts } = require('./helpers/inline-script');

describe('Custom Protocol Handlers & Route Resolution', () => {
  describe('getRouteFromUrl', () => {
    it('resolves welcome route for napture://welcome and napture://newtab', () => {
      expect(getRouteFromUrl('napture://welcome')).toBe('welcome');
      expect(getRouteFromUrl('napture://newtab')).toBe('welcome');
    });

    it('resolves settings route for napture://settings', () => {
      expect(getRouteFromUrl('napture://settings')).toBe('settings');
    });

    it('resolves history route for napture://history', () => {
      expect(getRouteFromUrl('napture://history')).toBe('history');
    });

    it('resolves keyboard shortcuts route for napture://keyboard', () => {
      expect(getRouteFromUrl('napture://keyboard')).toBe('keyboard');
      expect(getRouteFromUrl('napture://shortcuts')).toBe('keyboard');
    });

    it('resolves force update route for napture://update-force and napture://force-update', () => {
      expect(getRouteFromUrl('napture://update-force')).toBe('update-force');
      expect(getRouteFromUrl('napture://force-update')).toBe('update-force');
    });

    it('resolves error route for napture://error', () => {
      expect(getRouteFromUrl('napture://error?code=-105')).toBe('error');
    });

    it('falls back to welcome for unrecognized routes', () => {
      expect(getRouteFromUrl('napture://unknown-route')).toBe('welcome');
    });
  });

  describe('Session protocol registration', () => {
    it('registers napture:// on a container partition, not only the default session', () => {
      const targetSession = { protocol: { handle: jest.fn() } };
      setupProtocolHandlers(targetSession);
      expect(targetSession.protocol.handle).toHaveBeenCalledWith(
        'napture',
        handleCustomProtocolRequest
      );
    });

    it('reuses the default-session protocol object when no session is passed', () => {
      setupProtocolHandlers();
      const { protocol } = require('electron');
      expect(protocol.handle).toHaveBeenCalledWith('napture', handleCustomProtocolRequest);
    });

    it('registers handlers when each browser session is configured', () => {
      const main = fs.readFileSync(
        path.join(__dirname, '../../napture/main.js'),
        'utf8'
      );
      expect(main).toContain('setupProtocolHandlers(targetSession)');
      expect(main).toContain('configureContainerSession = (targetSession) => configureSession(targetSession, false)');
    });

    it('keeps internal new-tab views transparent instead of painting a late page tone', () => {
      const main = fs.readFileSync(
        path.join(__dirname, '../../napture/main.js'),
        'utf8'
      );
      expect(main).toContain('const isInternalPage = !url || isWelcomeUrl(url)');
      expect(main).toContain("const targetColor = isInternalPage ? 'transparent'");
      expect(main).toContain("view.setBackgroundColor('#00000000')");
    });

    it('keeps the default white canvas for web pages when the dynamic background tone is applied', () => {
      const main = fs.readFileSync(
        path.join(__dirname, '../../napture/main.js'),
        'utf8'
      );
      // The view background color also sets the page base canvas color, so the
      // dynamic-background tone must not replace the default white canvas.
      expect(main).toContain('applyTabBackgroundForUrl(view, url);');
      expect(main).toContain("view.setBackgroundColor('#ffffff');");
      expect(main).not.toContain('view.setBackgroundColor(targetColor);');
    });
  });

  describe('Path Traversal Prevention in handleCustomProtocolRequest', () => {
    it('blocks path traversal attempts with HTTP 403 Forbidden', () => {
      const response1 = handleCustomProtocolRequest({ url: 'napture://assets/../secret.txt' });
      expect(response1.status).toBe(403);

      const response2 = handleCustomProtocolRequest({ url: 'napture://assets/%2e%2e/passwd' });
      expect(response2.status).toBe(403);
    });
  });

  describe('handleCustomProtocolRequest HTML Responses', () => {
    it('returns text/html response for napture://welcome', async () => {
      const res = handleCustomProtocolRequest({ url: 'napture://welcome' });
      expect(res.headers.get('Content-Type')).toContain('text/html');

      const text = await res.text();
      expect(text).toContain('<!DOCTYPE html>');
      expect(text).toContain('New Tab');
    });

    it('compiles every inline script on the new tab page', async () => {
      const res = handleCustomProtocolRequest({ url: 'napture://welcome' });
      const text = await res.text();
      const pageScript = fs.readFileSync(path.resolve(__dirname, '../../napture/pages/welcome-page.js'), 'utf8');
      const coreScript = fs.readFileSync(path.resolve(__dirname, '../../napture/renderer/snippets-core.js'), 'utf8');
      const scripts = [coreScript, pageScript];

      scripts.forEach((source) => {
        expect(() => new Function(source)).not.toThrow();
      });
    });

    it('wires Quick Site Snippets into the new tab page search box', async () => {
      const res = handleCustomProtocolRequest({ url: 'napture://welcome' });
      const text = await res.text();

      const sources = text + fs.readFileSync(path.resolve(__dirname, '../../napture/pages/welcome-page.js'), 'utf8')
        + fs.readFileSync(path.resolve(__dirname, '../../napture/renderer/snippets-core.js'), 'utf8');
      expect(sources).toContain('NaptureSnippets = factory()');
      expect(sources).toContain('var snippetList');
      expect(sources).toContain('NaptureSnippets.resolve(q, snippetList)');
      expect(sources).toContain('NaptureSnippets.suggestions(val, snippetList)');
      expect(sources).toContain('acceptInlineCompletion()');
      expect(sources).toContain('e.key === "Tab" || e.key === "ArrowRight"');
      // Snippets must win before the search/domain fallbacks.
      const submitIndex = sources.indexOf('NaptureSnippets.resolve(q, snippetList)');
      const searchFallbackIndex = sources.indexOf('targetUrl = searchBaseUrl');
      expect(submitIndex).toBeGreaterThan(-1);
      expect(searchFallbackIndex).toBeGreaterThan(submitIndex);
    });

    it('returns text/html response for napture://settings', async () => {
      const res = handleCustomProtocolRequest({ url: 'napture://settings' });
      expect(res.headers.get('Content-Type')).toContain('text/html');

      const text = await res.text();
      expect(text).toContain('<!DOCTYPE html>');
      expect(text).toContain('Settings');
    });

    it('returns text/html response for napture://history', async () => {
      const res = handleCustomProtocolRequest({ url: 'napture://history' });
      expect(res.headers.get('Content-Type')).toContain('text/html');

      const text = await res.text();
      expect(text).toContain('<!DOCTYPE html>');
      expect(text).toContain('History');
    });

    it('returns text/html response for napture://update-force', async () => {
      const res = handleCustomProtocolRequest({ url: 'napture://update-force' });
      expect(res.headers.get('Content-Type')).toContain('text/html');

      const text = await res.text();
      expect(text).toContain('<!DOCTYPE html>');
      expect(text).toContain('Napture Force Update');
      expect(text).toContain('Napture is up to date');
    });

    it('sends framing headers on every internal page response', async () => {
      const routes = [
        'napture://welcome',
        'napture://newtab',
        'napture://settings',
        'napture://history',
        'napture://downloads',
        'napture://about',
        'napture://grimoire',
        'napture://keyboard',
        'napture://update-force',
        'napture://error?code=-105'
      ];

      for (const url of routes) {
        const res = handleCustomProtocolRequest({ url });
        expect(res.headers.get('Content-Type')).toContain('text/html');
        expect(res.headers.get('Content-Security-Policy')).toContain("frame-ancestors 'none'");
        expect(res.headers.get('X-Frame-Options')).toBe('DENY');
        await res.text();
      }
    });

    it('gives the keyboard page a strict content policy', async () => {
      const res = handleCustomProtocolRequest({ url: 'napture://keyboard' });
      const html = await res.text();
      const meta = /<meta http-equiv="Content-Security-Policy" content="([^"]*)">/.exec(html);

      expect(meta).not.toBeNull();
      const csp = meta[1];
      expect(csp).toContain("default-src 'self'");
      const scriptSrc = csp.split(';').find((part) => part.trim().startsWith('script-src')) || '';
      expect(scriptSrc).toContain("'self' napture:");
      expect(scriptSrc).not.toContain('unsafe-inline');
      expect(scriptSrc).not.toContain('unsafe-eval');
      expect(csp).not.toContain('connect-src *');
      expect(csp).toContain("connect-src 'self'");
      expect(csp).toContain("object-src 'none'");
      expect(csp).toContain("base-uri 'none'");
      expect(csp).toContain("frame-ancestors 'none'");
      expect(csp).toContain("form-action 'none'");
    });

    it('gives the welcome page a content policy in its markup', async () => {
      const res = handleCustomProtocolRequest({ url: 'napture://welcome' });
      const html = await res.text();
      const meta = /<meta http-equiv="Content-Security-Policy" content="([^"]*)">/.exec(html);

      expect(meta).not.toBeNull();
      expect(meta[1]).toContain("default-src 'self'");
      expect(meta[1]).toContain("frame-ancestors 'none'");
    });
  });
});
