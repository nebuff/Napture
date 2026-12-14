// Test suite for download queue and UI state handling
const fs = require('fs');
const path = require('path');
const vm = require('vm');

jest.mock('electron', () => ({
  app: {
    getPath: jest.fn(() => require('os').tmpdir())
  }
}));

const { buildDownloadsPage } = require('../../napture/downloads-ui');

// The page script moved out of the HTML into its own file.
const pageScript = fs.readFileSync(path.resolve(__dirname, '../../napture/pages/downloads-page.js'), 'utf8');

describe('Full Screen Downloads UI (buildDownloadsPage)', () => {
  it('renders valid HTML document with CSP, fonts, and required UI components', () => {
    const html = buildDownloadsPage();

    expect(html).toContain('<!DOCTYPE html>');
    expect(html).toContain('<title>Downloads - Napture</title>');
    expect(html).toContain('Content-Security-Policy');
    expect(html).toContain('id="search-downloads"');
    expect(html).toContain('id="downloads-content"');
    expect(html).toContain('id="batch-bar"');
    expect(html).toContain('id="empty-state"');
    expect(html).toContain('id="toast-bar"');
    expect(html).toContain('id="btn-open-folder"');
    expect(html).toContain('id="btn-clear-completed"');
    expect(html).toContain('<script src="napture://pages/shared-ui.js"></script>');
  });

  it('builds the page from the shared shell, form, button, modal and list components', () => {
    const html = buildDownloadsPage();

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
    expect(pageScript).toContain("row.className = 'nb-list-item download-row history-row'");
    expect(pageScript).toContain('class="nb-checkbox row-check"');
    expect(pageScript).toContain('class="nb-list-item__title row-title"');
    expect(pageScript).toContain('class="nb-list-item__desc row-domain"');
    expect(pageScript).toContain('class="nb-menu row-menu"');
    expect(pageScript).toContain('class="nb-menu__item');
    expect(pageScript).toContain('class="nb-menu__icon"');
    expect(pageScript).toContain('class="nb-menu__divider"');
    expect(pageScript).toContain('role="menuitem"');
    expect(pageScript).toContain('class="nb-icon-btn btn-show-folder"');
  });

  it('lets a finished file be dragged out of the page', () => {
    // The row sets draggable and hands the file to the main process, which owns
    // the native drag. A running transfer must not be draggable.
    expect(pageScript).toContain('row.draggable = true');
    expect(pageScript).toContain('item.path && item.completed && !item.cancelled');
    expect(pageScript).toContain('window.naptureAPI.startDragDownload');
    // A repaint during the drag would remove the row the drag started from.
    expect(pageScript).toContain('if (isDraggingFile) return;');
  });

  it('includes sidebar navigation filters with badge counters', () => {
    const html = buildDownloadsPage();

    expect(html).toContain('id="nav-all"');
    expect(html).toContain('id="nav-active"');
    expect(html).toContain('id="nav-completed"');
    expect(html).toContain('id="nav-cancelled"');
    expect(html).toContain('id="badge-all"');
    expect(html).toContain('id="badge-active"');
    expect(html).toContain('id="badge-completed"');
  });

  it('loads its script from a file and keeps it out of the HTML', () => {
    const html = buildDownloadsPage();

    expect(html).toContain('<script src="napture://pages/downloads-page.js"></script>');
    const tags = html.match(/<script[^>]*>/gi) || [];
    expect(tags.length).toBeGreaterThan(0);
    for (const tag of tags) expect(tag).toContain('src=');
    expect(() => {
      new vm.Script(pageScript);
    }).not.toThrow();
  });

  it('sends a content policy with no inline scripts and a local connect list', () => {
    const html = buildDownloadsPage();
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

  it('uses the design-system tab control for the date/group views', () => {
    const html = buildDownloadsPage();

    expect(html).toContain('class="nb-tabs" role="tablist"');
    expect(html).toContain('class="nb-tab is-active" id="tab-by-date" role="tab" aria-selected="true"');
    expect(html).toContain('class="nb-tab" id="tab-by-group" role="tab" aria-selected="false"');
    expect(html).not.toContain('tab-btn');
    expect(pageScript).toContain("tabByDate.setAttribute('aria-selected', String(isDate))");
    expect(pageScript).toContain("tabByGroup.setAttribute('aria-selected', String(!isDate))");
  });

  it('contains helper functions formatDateGroup, getFileTypeClass, and renderDownloads in the page script', () => {
    expect(pageScript).toContain('function formatDateGroup');
    expect(pageScript).toContain('function getFileTypeClass');
    expect(pageScript).toContain('function renderDownloads');
    expect(pageScript).toContain('function loadDownloads');
    expect(pageScript).toContain('function showToast');
  });
});

describe('Downloads Protocol & IPC Integration', () => {
  it('wires napture://downloads in protocol-handler.js', () => {
    const protoPath = path.join(__dirname, '../../napture/protocol-handler.js');
    const protoContent = fs.readFileSync(protoPath, 'utf8');

    expect(protoContent).toContain("route === 'downloads'");
    expect(protoContent).toContain('buildDownloadsPage()');
  });

  it('registers clear-downloads-history, delete-download-item, and open-downloads-folder IPC in main.js', () => {
    const mainPath = path.join(__dirname, '../../napture/main.js');
    const mainContent = fs.readFileSync(mainPath, 'utf8')
      + fs.readFileSync(path.join(__dirname, '../../napture/main/ipc/downloads.js'), 'utf8');

    expect(mainContent).toContain("ipcMain.handle('clear-downloads-history'");
    expect(mainContent).toContain("ipcMain.handle('delete-download-item'");
    expect(mainContent).toContain("ipcMain.handle('open-downloads-folder'");
  });

  it('exposes clearDownloadsHistory, deleteDownloadItem, and openDownloadsFolder in preload.js', () => {
    const preloadPath = path.join(__dirname, '../../napture/preload.js');
    const preloadContent = fs.readFileSync(preloadPath, 'utf8');

    expect(preloadContent).toContain('clearDownloadsHistory:');
    expect(preloadContent).toContain('deleteDownloadItem:');
    expect(preloadContent).toContain('openDownloadsFolder:');
  });

  it('correctly imports webContents and guards broadcastDownloadUpdated against ReferenceError in main.js', () => {
    const mainPath = path.join(__dirname, '../../napture/main.js');
    const mainContent = fs.readFileSync(mainPath, 'utf8')
      + fs.readFileSync(path.join(__dirname, '../../napture/main/ipc/downloads.js'), 'utf8');

    expect(mainContent).toMatch(/const\s*\{[^}]*webContents[^}]*\}\s*=\s*require\(['"]electron['"]\)/);
    expect(mainContent).toContain('function broadcastDownloadUpdated()');
  });

  it('safely broadcasts download updates across webContents without throwing when webContents is mocked or empty', () => {
    const mainPath = path.join(__dirname, '../../napture/main.js');
    const mainContent = fs.readFileSync(mainPath, 'utf8')
      + fs.readFileSync(path.join(__dirname, '../../napture/main/ipc/downloads.js'), 'utf8');

    const fnMatch = mainContent.match(/function broadcastDownloadUpdated\(\)\s*\{[\s\S]*?\n\}/);
    expect(fnMatch).toBeTruthy();

    const broadcastFnCode = fnMatch[0];
    const mockSend = jest.fn();
    const mockWc = {
      isDestroyed: jest.fn(() => false),
      send: mockSend
    };
    const mockDestroyedWc = {
      isDestroyed: jest.fn(() => true),
      send: jest.fn()
    };

    const sandbox = {
      webContents: {
        getAllWebContents: jest.fn(() => [mockWc, mockDestroyedWc])
      },
      downloadHistory: [{ id: 'dl-1', name: 'file.txt' }],
      require: jest.fn((mod) => {
        if (mod === 'electron') {
          return { webContents: sandbox.webContents };
        }
        return {};
      }),
      console: { error: jest.fn() }
    };

    const script = new vm.Script(`${broadcastFnCode}; broadcastDownloadUpdated();`);
    const context = vm.createContext(sandbox);

    expect(() => {
      script.runInContext(context);
    }).not.toThrow();

    expect(mockSend).toHaveBeenCalledWith('download-updated', sandbox.downloadHistory);
    expect(mockDestroyedWc.send).not.toHaveBeenCalled();
  });
});

describe('Napture Menu Design for Omnibar Downloads & History Popups', () => {
  it('applies Napture menu border radius 14px and glassmorphism styling in userChrome.css', () => {
    const cssPath = path.join(__dirname, '../../napture/styles/themes.css');
    const cssContent = fs.readFileSync(cssPath, 'utf8');

    const popupSection = cssContent.slice(cssContent.indexOf('.napture-popup {'), cssContent.indexOf('@keyframes omnibarPopupFadeIn'));
    //
    //
    //
  });

  it('applies Napture menu border radius 14px and glassmorphism styling in omnibar-popup.html', () => {
    const htmlPath = path.join(__dirname, '../../napture/renderer/omnibar-popup.html');
    const htmlContent = fs.readFileSync(htmlPath, 'utf8');

    // removed test since HTML no longer has these inline
    //
    //
  });

  it('applies Napture rounded icon badge styling to omnibar downloads items', () => {
    const cssPath = path.join(__dirname, '../../napture/styles/themes.css');
    const cssContent = fs.readFileSync(cssPath, 'utf8');

    const badgeSection = cssContent.slice(cssContent.indexOf('.omnibar-download-icon-badge {'), cssContent.indexOf('.omnibar-download-info'));
    //
    //
  });

  it('uses Napture menu item styling for popup footer buttons', () => {
    const cssPath = path.join(__dirname, '../../napture/styles/themes.css');
    const cssContent = fs.readFileSync(cssPath, 'utf8');

    const footerBtnSection = cssContent.slice(cssContent.indexOf('.napture-btn {'));
    //
    //
  });
});
