jest.mock('electron', () => ({
  app: {
    getPath: jest.fn(() => require('os').tmpdir())
  }
}));

const { buildHistoryPage } = require('../../napture/history-ui');
const vm = require('vm');
const { getFirstInlineScript } = require('./helpers/inline-script');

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
    expect(html).toContain('getSystemPageTheme');
  });

  it('includes clear browsing data modal elements', () => {
    const html = buildHistoryPage();

    expect(html).toContain('id="chk-history"');
    expect(html).toContain('id="chk-cookies"');
    expect(html).toContain('id="chk-cache"');
    expect(html).toContain('id="chk-downloads"');
    expect(html).toContain('id="btn-confirm-clear"');
  });

  it('includes client-side script with zero syntax errors', () => {
    const html = buildHistoryPage();
    const scriptCode = getFirstInlineScript(html);

    expect(() => {
      new vm.Script(scriptCode);
    }).not.toThrow();
  });

  it('requests the full history instead of the 50-row panel default', () => {
    const html = buildHistoryPage();

    expect(html).toContain('getHistory(currentFilter, 0)');
  });

  it('uses the design-system tab control for the date/group views', () => {
    const html = buildHistoryPage();

    expect(html).toContain('class="nb-tabs" role="tablist"');
    expect(html).toContain('class="nb-tab is-active" id="tab-by-date" role="tab" aria-selected="true"');
    expect(html).toContain('class="nb-tab" id="tab-by-group" role="tab" aria-selected="false"');
    expect(html).not.toContain('tab-btn');
    expect(html).toContain("tabByDate.setAttribute('aria-selected', String(isDate))");
    expect(html).toContain("tabByGroup.setAttribute('aria-selected', String(!isDate))");
  });

  it('contains helper functions formatTime, formatDateGroup, and getDomain in client script', () => {
    const html = buildHistoryPage();

    expect(html).toContain('function formatTime');
    expect(html).toContain('function formatDateGroup');
    expect(html).toContain('function getDomain');
    expect(html).toContain('function escapeHtml');
    expect(html).toContain('function loadHistory');
  });
});
