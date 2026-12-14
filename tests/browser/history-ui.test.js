jest.mock('electron', () => ({
  app: {
    getPath: jest.fn(() => require('os').tmpdir())
  }
}));

const fs = require('fs');
const path = require('path');
const { buildHistoryPage } = require('../../napture/history-ui');
const vm = require('vm');

// The page script moved out of the HTML into its own file, so the assertions
// read that file and run it directly.
const pageScript = fs.readFileSync(path.resolve(__dirname, '../../napture/pages/history-page.js'), 'utf8');

describe('Full Screen History UI (buildHistoryPage)', () => {
  it('renders valid HTML document with CSP, fonts, and required UI components', () => {
    const html = buildHistoryPage();

    expect(html).toContain('<!DOCTYPE html>');
    expect(html).toContain('<title>');
    expect(html).toContain('Content-Security-Policy');
    expect(html).toContain('id="search-history"');
    expect(html).toContain('id="history-content"');
    expect(html).toContain('id="batch-bar"');
    expect(html).toContain('id="modal-clear"');
    expect(html).toContain('id="empty-state"');
    expect(html).toContain('id="toast-bar"');
    expect(html).toContain('<script src="napture://pages/shared-ui.js"></script>');
  });

  it('builds the page from the shared shell, form, button, modal and list components', () => {
    const html = buildHistoryPage();

    expect(html).toContain('class="nb-app"');
    expect(html).toContain('class="nb-shell"');
    expect(html).toContain('class="nb-main"');
    expect(html).toContain('class="nb-page__scroll nb-scroll"');
    expect(html).toContain('class="nb-content"');
    expect(html).toContain('class="nb-input-group search-field"');
    expect(html).toContain('class="nb-input"');
    expect(html).toContain('class="nb-card batch-bar"');
    expect(html).toContain('class="nb-empty empty-state"');
    expect(html).toContain('class="nb-modal"');
    expect(html).toContain('class="nb-checkbox clear-option"');
    expect(html).toContain('nb-btn--danger');

    // Match the chrome and native context menus, which render in Outfit.
    expect(html).toContain('family=Outfit');
    expect(html).not.toContain('family=Inter');

    expect(html).not.toContain('class="main-area"');
    expect(html).not.toContain('class="modal-overlay"');
    expect(html).not.toContain('class="popover-menu"');
  });

  it('renders rows with the shared list, checkbox and menu components', () => {
    expect(pageScript).toContain("row.className = 'nb-list-item history-row'");
    expect(pageScript).toContain('class="nb-checkbox row-check"');
    expect(pageScript).toContain('class="nb-list-item__title row-title"');
    expect(pageScript).toContain('class="nb-list-item__desc row-domain"');
    expect(pageScript).toContain('class="nb-menu row-menu"');
    expect(pageScript).toContain('class="nb-menu__item');
    expect(pageScript).toContain('class="nb-menu__icon"');
    expect(pageScript).toContain('class="nb-menu__divider"');
    expect(pageScript).toContain('role="menuitem"');
    expect(pageScript).toContain('class="nb-icon-btn action-menu-btn"');
  });

  it('includes clear browsing data modal elements', () => {
    const html = buildHistoryPage();

    expect(html).toContain('id="chk-history"');
    expect(html).toContain('id="chk-cookies"');
    expect(html).toContain('id="chk-cache"');
    expect(html).toContain('id="chk-downloads"');
    expect(html).toContain('id="btn-confirm-clear"');
  });

  it('loads its script from a file and keeps it out of the HTML', () => {
    const html = buildHistoryPage();

    expect(html).toContain('<script src="napture://pages/history-page.js"></script>');
    const tags = html.match(/<script[^>]*>/gi) || [];
    expect(tags.length).toBeGreaterThan(0);
    for (const tag of tags) expect(tag).toContain('src=');
    expect(() => {
      new vm.Script(pageScript);
    }).not.toThrow();
  });

  it('sends a content policy with no inline scripts and a local connect list', () => {
    const html = buildHistoryPage();
    const csp = /<meta http-equiv="Content-Security-Policy" content="([^"]*)">/.exec(html)[1];

    const scriptSrc = csp.split(';').find((part) => part.trim().startsWith('script-src')) || '';
    expect(scriptSrc).toContain("'self'");
    expect(scriptSrc).not.toContain('unsafe-inline');
    expect(csp).toContain("connect-src 'self'");
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain("base-uri 'none'");
    expect(csp).toContain("form-action 'none'");
  });

  it('requests the full history instead of the 50-row panel default', () => {
    expect(pageScript).toContain('getHistory(currentFilter, 0)');
  });

  it('uses the design-system tab control for the date/group views', () => {
    const html = buildHistoryPage();

    expect(html).toContain('class="nb-tabs" role="tablist"');
    expect(html).toContain('class="nb-tab is-active" id="tab-by-date" role="tab" aria-selected="true"');
    expect(html).toContain('class="nb-tab" id="tab-by-group" role="tab" aria-selected="false"');
    expect(html).not.toContain('tab-btn');
    expect(pageScript).toContain("tabByDate.setAttribute('aria-selected', String(isDate))");
    expect(pageScript).toContain("tabByGroup.setAttribute('aria-selected', String(!isDate))");
  });

  it('contains helper functions formatTime, formatDateGroup, and getDomain in the page script', () => {
    expect(pageScript).toContain('function formatTime');
    expect(pageScript).toContain('function formatDateGroup');
    expect(pageScript).toContain('function getDomain');
    expect(pageScript).toContain('function escapeHtml');
    expect(pageScript).toContain('function loadHistory');
  });
});
