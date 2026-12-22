const fs = require('fs');
const path = require('path');
const os = require('os');
const vm = require('vm');
const { JSDOM } = require('jsdom');
const { getFirstInlineScript } = require('./helpers/inline-script');

// The page script and the shared helpers now live in their own files. jsdom
// does not fetch napture://, so the tests put them back into the document.
const settingsScript = fs.readFileSync(path.resolve(__dirname, '../../napture/pages/settings-page.js'), 'utf8');
const sharedUiScript = fs.readFileSync(path.resolve(__dirname, '../../napture/pages/shared-ui.js'), 'utf8');
const releaseNotesScript = fs.readFileSync(path.resolve(__dirname, '../../napture/release-notes.js'), 'utf8');
// The values the page script reads, taken from a freshly built page.
function pageDataJson() {
  const html = require('../../napture/settings-ui').buildSettingsPage();
  const block = /<script type="application\/json" id="page-data">([\s\S]*?)<\/script>/.exec(html);
  return block ? block[1] : '{}';
}

function inlinePageScripts(html) {
  return html
    .replace('<script src="napture://pages/release-notes.js"></script>', '<script>' + releaseNotesScript + '</script>')
    .replace('<script src="napture://pages/settings-page.js"></script>', '<script>' + settingsScript + '</script>')
    .replace('<script src="napture://pages/shared-ui.js"></script>', '<script>' + sharedUiScript + '</script>');
}

jest.mock('electron', () => ({
  app: { getPath: jest.fn(() => require('os').tmpdir()) }
}));

jest.mock('../../napture/db/history', () => ({
  getSetting: jest.fn(() => null),
  setSetting: jest.fn(),
  getAllSettings: jest.fn(() => ({})),
  saveAllSettings: jest.fn()
}));

describe('Settings page dynamic background', () => {
  beforeEach(() => {
    jest.resetModules();
  });

  it('paints the window tone, switches to the light theme, and clears with the toggle', async () => {
    const { buildSettingsPage } = require('../../napture/settings-ui');
    let theme = { enabled: true, color: '#1a2b3c', isLight: false };
    const settingListeners = [];
    const api = {
      getSystemPageTheme: () => Promise.resolve(theme),
      onSettingChanged: (callback) => { settingListeners.push(callback); return () => {}; },
      getSettings: () => Promise.resolve({}),
      extensionsList: () => Promise.resolve([]),
      onExtensionsChanged: () => () => {},
      onBrowserDataImported: () => () => {},
      isDefaultBrowser: () => Promise.resolve(false),
      checkForUpdates: () => Promise.resolve({ updateAvailable: false })
    };

    const dom = new JSDOM(inlinePageScripts(buildSettingsPage()), {
      runScripts: 'dangerously',
      pretendToBeVisual: true,
      beforeParse(window) {
        window.naptureAPI = new Proxy(api, {
          get(target, prop) {
            if (prop in target) return target[prop];
            return () => Promise.resolve(null);
          }
        });
        window.scrollTo = () => {};
      }
    });

    try {
      await new Promise((resolve) => setTimeout(resolve, 60));
      const document = dom.window.document;
      const emitSetting = (key, value) => settingListeners.forEach((callback) => callback({ key, value }));

      expect(document.documentElement.style.getPropertyValue('--nb-bg-app')).toBe('#1a2b3c');
      expect(document.body.style.getPropertyValue('--nb-bg-app')).toBe('#1a2b3c');
      expect(document.body.classList.contains('has-light-theme')).toBe(false);

      theme = { enabled: true, color: '#f0f0f0', isLight: true };
      emitSetting('customBackgroundRules', '[]');
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(document.body.classList.contains('has-light-theme')).toBe(true);

      theme = { enabled: false, color: null, isLight: false };
      emitSetting('dynamicBackground', false);
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(document.documentElement.style.getPropertyValue('--nb-bg-app')).toBe('');
      expect(document.body.classList.contains('has-light-theme')).toBe(false);
    } finally {
      dom.window.close();
    }
  });

  it('drops the opaque canvas while the window material is active', async () => {
    const { buildSettingsPage } = require('../../napture/settings-ui');
    let theme = { enabled: true, color: '#1a2b3c', isLight: false, material: true };
    const settingListeners = [];
    const api = {
      getSystemPageTheme: () => Promise.resolve(theme),
      onSettingChanged: (callback) => { settingListeners.push(callback); return () => {}; },
      getSettings: () => Promise.resolve({}),
      extensionsList: () => Promise.resolve([]),
      onExtensionsChanged: () => () => {},
      onBrowserDataImported: () => () => {},
      isDefaultBrowser: () => Promise.resolve(false),
      checkForUpdates: () => Promise.resolve({ updateAvailable: false })
    };

    const dom = new JSDOM(inlinePageScripts(buildSettingsPage()), {
      runScripts: 'dangerously',
      pretendToBeVisual: true,
      beforeParse(window) {
        window.naptureAPI = new Proxy(api, {
          get(target, prop) {
            if (prop in target) return target[prop];
            return () => Promise.resolve(null);
          }
        });
        window.scrollTo = () => {};
      }
    });

    try {
      await new Promise((resolve) => setTimeout(resolve, 60));
      const document = dom.window.document;
      expect(document.documentElement.classList.contains('has-window-material')).toBe(true);
      expect(document.documentElement.style.getPropertyValue('--nb-bg-app')).toBe('');
      expect(document.body.classList.contains('has-light-theme')).toBe(false);

      theme = { enabled: true, color: '#1a2b3c', isLight: false, material: false };
      settingListeners.forEach((callback) => callback({ key: 'dynamicBackground', value: true }));
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(document.documentElement.classList.contains('has-window-material')).toBe(false);
      expect(document.documentElement.style.getPropertyValue('--nb-bg-app')).toBe('#1a2b3c');
    } finally {
      dom.window.close();
    }
  });
});

describe('Settings page canvas', () => {
  beforeEach(() => {
    jest.resetModules();
  });

  it('uses the shared page background instead of a hardcoded colour', () => {
    const { buildSettingsPage } = require('../../napture/settings-ui');
    const html = inlinePageScripts(buildSettingsPage());

    expect(html).toContain('background-color: var(--bg-app);');
    expect(html).not.toContain('#0F0F14');
  });
});

describe('Search engine suggestions setting', () => {
  beforeEach(() => {
    jest.resetModules();
  });

  it('is enabled by default and rendered as a toggle', () => {
    const { buildSettingsPage, getDefaultSettings } = require('../../napture/settings-ui');

    expect(getDefaultSettings().addressSuggestions).toBe(true);
    expect(buildSettingsPage()).toContain('id="setting-addressSuggestions"');
  });
});

describe('Inline autocomplete setting', () => {
  beforeEach(() => {
    jest.resetModules();
  });

  it('is enabled by default and rendered as a toggle', () => {
    const { buildSettingsPage, getDefaultSettings } = require('../../napture/settings-ui');

    expect(getDefaultSettings().inlineAutocomplete).toBe(true);
    const html = inlinePageScripts(buildSettingsPage());
    expect(html).toContain('id="setting-inlineAutocomplete"');
    expect(html).toContain('Inline Domain Autocomplete');
  });
});

describe('Settings UI Languages and Options', () => {
  beforeEach(() => {
    jest.resetModules();
  });

  it('removes the Optimize Database option', () => {
    const { buildSettingsPage } = require('../../napture/settings-ui');
    const html = inlinePageScripts(buildSettingsPage());

    expect(html).not.toContain('id="btn-optimize-db"');
    expect(html).not.toContain('Optimize Database Storage');
  });

  it('removes Multilingual Spell Checking and Offer to Translate Foreign Pages', () => {
    const { buildSettingsPage } = require('../../napture/settings-ui');
    const html = inlinePageScripts(buildSettingsPage());

    expect(html).not.toContain('id="setting-spellCheck"');
    expect(html).not.toContain('Multilingual Spell Checking');
    expect(html).not.toContain('id="setting-offerTranslate"');
    expect(html).not.toContain('Offer to Translate Foreign Pages');
  });

  it('only includes en-US, en-CA, and cute in Interface Language dropdown', () => {
    const { buildSettingsPage } = require('../../napture/settings-ui');
    const html = inlinePageScripts(buildSettingsPage());

    expect(html).toContain('value="en-US"');
    expect(html).toContain('English (United States)');
    expect(html).toContain('value="en-CA"');
    expect(html).toContain('English (Canadian)');
    expect(html).toContain('value="cute"');
    expect(html).toContain('Cute Engwish');

    // Make sure obsolete locales are removed
    expect(html).not.toContain('value="en-GB"');
    expect(html).not.toContain('value="es-ES"');
    expect(html).not.toContain('value="fr-FR"');
    expect(html).not.toContain('value="de-DE"');
    expect(html).not.toContain('value="ja-JP"');
  });

  it('does not include the feedback note in the languages section', () => {
    const { buildSettingsPage } = require('../../napture/settings-ui');
    const html = inlinePageScripts(buildSettingsPage());

    expect(html).not.toContain("Don't see your language");
    expect(html).not.toContain("Don't see ur wanguwage");
  });

  it('renders authentic Canadian English when language is en-CA', () => {
    const hist = require('../../napture/db/history');
    hist.getAllSettings.mockReturnValue({ language: 'en-CA' });

    const { buildSettingsPage } = require('../../napture/settings-ui');
    const html = inlinePageScripts(buildSettingsPage());

    expect(html).toContain('Appearance & Features');
    expect(html).toContain('Toolbar Preferences');
    expect(html).toContain('About Napture, eh?');
    expect(html).toContain('Downloads (sorry!)');
  });

  it('renders Cute Engwish across sections when language is cute', () => {
    const hist = require('../../napture/db/history');
    hist.getAllSettings.mockReturnValue({ language: 'cute' });

    const { buildSettingsPage } = require('../../napture/settings-ui');
    const html = inlinePageScripts(buildSettingsPage());

    expect(html).toContain('Appeawance & Featwwes');
    expect(html).toContain('Wanguage');
    expect(html).toContain('Settingws');
    expect(html).toContain('D-Downwoads & Fowdews');
    expect(html).toContain('Pwivacy & Secwwity');
  });

  it('leaves bookmark folder options to the bookmarks widget card', () => {
    const { buildSettingsPage } = require('../../napture/settings-ui');
    const html = inlinePageScripts(buildSettingsPage());

    expect(html).not.toContain('id="setting-folderHoverOpen"');
    expect(html).not.toContain('id="setting-openFolderInMenu"');
  });

  it('renders Customize Toolbar button and visual builder modal in the Toolbar settings section', () => {
    const { buildSettingsPage } = require('../../napture/settings-ui');
    const html = inlinePageScripts(buildSettingsPage());

    expect(html).toContain('id="btn-customize-toolbar"');
    expect(html).toContain('Customize Toolbar');
    expect(html).toContain('id="modal-toolbar-customizer"');
    expect(html).toContain('id="toolbar-visual-view"');
    expect(html).toContain('id="toolbar-live-preview"');
    expect(html).toContain('id="toolbar-items-list"');
    expect(html).toContain('id="toolbar-available-tray"');
    expect(html).toContain('id="active-toolbar-count-badge"');
    expect(html).toContain('id="customizer-context-menu"');
    expect(html).toContain('id="toolbar-code-editor"');
    expect(html).toContain('id="btn-reset-toolbar-defaults"');
  });

  it('renders container management directly in the Containers settings section', () => {
    const { buildSettingsPage } = require('../../napture/settings-ui');
    const html = inlinePageScripts(buildSettingsPage());

    expect(html).toContain('data-target="containers"');
    expect(html).toContain('id="sec-containers"');
    expect(html).not.toContain('containers-settings-summary');
    expect(html).not.toContain('isolated cookies & storage');
    expect(html).toContain('id="btn-new-container"');
    expect(html).toContain('id="containers-settings-list"');
    expect(html).toContain('id="container-settings-form"');
    expect(html).toContain('id="container-sites-settings-list"');
    expect(html).toContain('id="container-settings-site-input"');
    expect(html).toContain('id="container-settings-site-container"');
    expect(html).toContain('id="btn-assign-container-site"');
    expect(html).toContain('initContainerSettings()');
    expect(html).toContain('window.naptureAPI.createContainer');
    expect(html).toContain('window.naptureAPI.updateContainer');
    expect(html).toContain('window.naptureAPI.deleteContainer');
    expect(html).toContain('window.naptureAPI.setContainerSite');
    expect(html).toContain('window.naptureAPI.onContainersChanged');
    expect(html).not.toContain('btn-open-container-manager');
  });

  it('renders the Alpha badge next to Battery Saver and no Memory Saver rows', () => {
    const { buildSettingsPage } = require('../../napture/settings-ui');
    const html = inlinePageScripts(buildSettingsPage());

    expect(html).toContain('Battery Saver <span class="alpha-badge">Alpha</span>');
    expect(html).not.toContain('Memory Saver');
    expect(html).not.toContain('id="setting-memorySaver"');
    expect(html).not.toContain('id="setting-memoryTarget"');
  });

  it('removes the Show Home Button toggle switch while retaining custom home URL field', () => {
    const { buildSettingsPage } = require('../../napture/settings-ui');
    const html = inlinePageScripts(buildSettingsPage());

    expect(html).not.toContain('id="setting-showHomeBtn"');
    expect(html).toContain('id="setting-homeUrl"');
    expect(html).not.toContain('display:none');
  });
});

describe('Containers settings management', () => {
  it('lists, creates, and assigns containers directly from Settings', async () => {
    const { buildSettingsPage, getDefaultSettings } = require('../../napture/settings-ui');
    const containers = [{ id: 'work', name: 'Work', color: '#f18e32', icon: 'briefcase' }];
    const sites = { 'example.com': 'work' };
    let created = null;
    let assigned = null;
    const api = {
      getSettings: () => Promise.resolve(getDefaultSettings()),
      saveSetting: () => Promise.resolve(true),
      getContainers: () => Promise.resolve({ containers, sites }),
      onContainersChanged: () => () => {},
      createContainer: (data) => {
        created = data;
        return Promise.resolve({
          containers: containers.concat([{ id: 'research', ...data }]),
          sites
        });
      },
      setContainerSite: (site, containerId) => {
        assigned = { site, containerId };
        return Promise.resolve({ containers, sites });
      },
      extensionsList: () => Promise.resolve([]),
      onExtensionsChanged: () => () => {},
      onSettingChanged: () => () => {},
      onSettingsNavigate: () => () => {},
      onBrowserDataImported: () => () => {},
      isDefaultBrowser: () => Promise.resolve(false),
      checkForUpdates: () => Promise.resolve({ updateAvailable: false })
    };

    const dom = new JSDOM(inlinePageScripts(buildSettingsPage()), {
      runScripts: 'dangerously',
      pretendToBeVisual: true,
      beforeParse(window) {
        window.naptureAPI = new Proxy(api, {
          get(target, prop) {
            if (prop in target) return target[prop];
            return () => Promise.resolve(null);
          }
        });
        window.scrollTo = () => {};
      }
    });

    try {
      await new Promise((resolve) => setTimeout(resolve, 50));
      const document = dom.window.document;
      expect(document.querySelectorAll('#containers-settings-list .card-row')).toHaveLength(1);
      expect(document.querySelectorAll('#container-sites-settings-list .card-row')).toHaveLength(1);

      document.getElementById('btn-new-container').click();
      const nameInput = document.getElementById('container-settings-name');
      expect(nameInput).not.toBeNull();
      expect(document.getElementById('container-settings-icon')).toBeNull();
      expect(document.querySelector('.container-settings-form').textContent).not.toContain('Icon');
      nameInput.value = 'Research';
      nameInput.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
      document.querySelector('[data-form-action="save"]').click();
      await new Promise((resolve) => setTimeout(resolve, 20));

      expect(created).toMatchObject({ name: 'Research' });
      expect(document.querySelectorAll('#containers-settings-list .card-row')).toHaveLength(2);

      const siteInput = document.getElementById('container-settings-site-input');
      const siteSelect = document.getElementById('container-settings-site-container');
      const optionValues = Array.from(siteSelect.options).map((option) => option.value);
      expect(optionValues).not.toContain('none');
      expect(optionValues).toEqual(['work', 'research']);
      expect(siteSelect.value).toBe('work');

      // The first container is selected by default; "No Container" is not an
      // option, so assigning works without touching the picker.
      siteInput.value = 'new.example';
      document.getElementById('btn-assign-container-site').click();
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(assigned).toEqual({ site: 'new.example', containerId: 'work' });
    } finally {
      dom.window.close();
    }
  });
});

describe('Site settings section', () => {
  it('uses the shared search field for page and site searches', () => {
    const { buildSettingsPage } = require('../../napture/settings-ui');
    const html = buildSettingsPage();

    expect(html).toContain('class="nb-input-group search-field"');
    expect(html).toContain('id="search-filter"');
    expect(html).toContain('class="nb-input-group site-search-field"');
    expect(html).toContain('id="site-search-input"');
    expect(html).not.toContain('class="search-input"');
  });

  it('includes the Site settings tab, site list, and confirmation dialog', () => {
    const { buildSettingsPage } = require('../../napture/settings-ui');
    const html = inlinePageScripts(buildSettingsPage());

    expect(html).toContain('data-target="sites"');
    expect(html).toContain('id="sec-sites"');
    expect(html).toContain('id="site-search-input"');
    expect(html).toContain('id="site-container-select"');
    expect(html).toContain('id="site-settings-list"');
    expect(html).toContain('id="site-settings-empty"');
    expect(html).toContain('site-settings-detail-dropdown');
    expect(html).toContain('site-settings-chevron');
    expect(html).toContain('id="btn-clear-all-site-data"');
    expect(html).toContain('id="modal-site-confirm"');
    expect(html).toContain('initSiteSettings()');
    expect(html).toContain('window.naptureAPI.getSiteData');
    expect(html).toContain('window.naptureAPI.clearSiteData');
    expect(html).toContain('window.naptureAPI.clearAllSiteData');
  });

  it('exposes the site data bridge in both settings and tab preloads', () => {
    const fs = require('fs');
    for (const file of ['preload.js', 'tab-preload.js']) {
      const source = fs.readFileSync(path.resolve(__dirname, '../../napture', file), 'utf8');
      expect(source).toContain("getSiteData: (containerId) => ipcRenderer.invoke('site-data:list', { containerId })");
      expect(source).toContain("clearSiteData: (payload) => ipcRenderer.invoke('site-data:clear', payload)");
      expect(source).toContain("clearAllSiteData: (containerId) => ipcRenderer.invoke('site-data:clear-all', { containerId })");
      expect(source).toContain("'site-data-changed'");
    }
    const settingsPreload = fs.readFileSync(path.resolve(__dirname, '../../napture/preload.js'), 'utf8');
    expect(settingsPreload).toContain("clearPageSiteData: (payload) => ipcRenderer.invoke('page-actions-clear-site-data', payload)");
  });

  it('lists, filters, and clears data for a single site', async () => {
    const { buildSettingsPage } = require('../../napture/settings-ui');
    const supported = { cookies: true, cache: true, history: true, permissions: true };
    const sites = [
      {
        host: 'example.com',
        origins: ['https://example.com'],
        historyCount: 2,
        historyLastVisit: Date.now(),
        cookieCount: 3,
        lastUsed: Date.now(),
        permissions: [{ name: 'camera', label: 'Camera', decision: 'allow', updatedAt: Date.now(), origin: 'https://example.com' }]
      },
      {
        host: 'cookies-only.test',
        origins: [],
        historyCount: 0,
        historyLastVisit: null,
        cookieCount: 1,
        lastUsed: null,
        permissions: []
      }
    ];
    const supportedWork = { cookies: true, cache: true, history: false, permissions: true };
    const workSites = [{ host: 'work.test', origins: [], historyCount: 0, historyLastVisit: null, cookieCount: 1, lastUsed: null, permissions: [] }];
    let cleared = null;
    let clearAllContainerId = null;
    let siteDataChanged = null;
    const requestedContainers = [];
    const api = {
      getContainers: () => Promise.resolve({
        containers: [{ id: 'work', name: 'Work', color: '#e05252', icon: 'briefcase' }],
        sites: {},
        defaultContainerId: 'none'
      }),
      onContainersChanged: () => () => {},
      onSiteDataChanged: (callback) => { siteDataChanged = callback; return () => {}; },
      getSiteData: (containerId) => {
        requestedContainers.push(containerId);
        return Promise.resolve(containerId === 'work'
          ? { supported: supportedWork, sites: workSites }
          : { supported, sites });
      },
      clearSiteData: (payload) => {
        cleared = payload;
        if (payload.permission) {
          const site = sites.find((item) => item.host === payload.host);
          if (site) site.permissions = (site.permissions || []).filter((permission) => permission.name !== payload.permission);
          return Promise.resolve({ supported, sites });
        }
        return Promise.resolve({ supported, sites: sites.filter((site) => site.host !== payload.host) });
      },
      clearAllSiteData: (containerId) => {
        clearAllContainerId = containerId;
        return Promise.resolve({ supported: containerId === 'work' ? supportedWork : supported, sites: [] });
      }
    };

    const dom = new JSDOM(inlinePageScripts(buildSettingsPage()), {
      runScripts: 'dangerously',
      pretendToBeVisual: true,
      beforeParse(window) {
        window.naptureAPI = new Proxy(api, {
          get(target, prop) {
            if (prop in target) return target[prop];
            return () => Promise.resolve(null);
          }
        });
        window.scrollTo = () => {};
      }
    });

    try {
      await new Promise((resolve) => setTimeout(resolve, 50));
      const document = dom.window.document;

      // The list aggregates every history row, so a restored settings tab must
      // not request it until Site settings is actually opened.
      expect(requestedContainers).toEqual([]);
      expect(document.querySelectorAll('#site-settings-list .card-row')).toHaveLength(0);

      document.querySelector('.nb-nav__item[data-target="sites"]').click();
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(requestedContainers[0]).toBe('none');
      expect(document.querySelectorAll('#site-settings-list .card-row')).toHaveLength(2);

      const containerSelect = document.getElementById('site-container-select');
      expect(Array.from(containerSelect.options).map((option) => option.value)).toEqual(['none', 'work']);

      const search = document.getElementById('site-search-input');
      search.value = 'cookies-only';
      search.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
      expect(document.querySelectorAll('#site-settings-list .card-row')).toHaveLength(1);
      search.value = '';
      search.dispatchEvent(new dom.window.Event('input', { bubbles: true }));

      document.querySelector('.site-settings-row [data-site-open]').click();
      const detail = document.getElementById('site-settings-detail');
      expect(detail.textContent).toContain('example.com');
      expect(detail.textContent).toContain('1 allowed');

      expect(detail.textContent).not.toContain('Open to revoke');

      // Permissions are their own dropdown so a single grant can be revoked
      // without clearing everything else the site stored. The whole row opens
      // it, not just the chevron.
      detail.querySelector('.site-permissions-row-toggle .row-info').click();
      const permissionRow = document.querySelector('#site-settings-detail .site-permission-row');
      expect(permissionRow.textContent).toContain('Camera');
      expect(permissionRow.textContent).toContain('Allowed');
      expect(permissionRow.textContent).toContain('https://example.com');
      permissionRow.querySelector('[data-permission-name="camera"]').click();
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(cleared).toEqual({
        host: 'example.com',
        containerId: 'none',
        categories: ['permissions'],
        permission: 'camera',
        origin: 'https://example.com'
      });

      // A permission answered elsewhere refreshes this page without a reload.
      expect(typeof siteDataChanged).toBe('function');
      sites[0].permissions.push({ name: 'microphone', label: 'Microphone', decision: 'allow', updatedAt: Date.now() });
      siteDataChanged();
      await new Promise((resolve) => setTimeout(resolve, 220));
      expect(document.getElementById('site-settings-detail').textContent).toContain('1 allowed');
      // The dropdown stays open across the refresh and shows the new grant.
      expect(document.getElementById('site-settings-detail').textContent).toContain('Microphone');

      // The controls drop down from the selected row instead of rendering at
      // the bottom of the page. The chevron replaces the old Manage button and
      // the same row collapses the dropdown again.
      expect(document.getElementById('site-settings-detail').parentElement.id).toBe('site-settings-list');
      expect(document.getElementById('btn-close-site-detail')).toBeNull();
      const toggle = document.querySelector('.site-settings-row [data-site-open]');
      expect(toggle.querySelector('.site-settings-chevron')).not.toBeNull();
      expect(toggle.classList.contains('btn')).toBe(false);
      expect(toggle.textContent.trim()).toBe('');
      toggle.click();
      expect(document.getElementById('site-settings-detail')).toBeNull();

      document.querySelector('.site-settings-row [data-site-open]').click();
      document.querySelector('#site-settings-detail [data-site-action="cookies"]').click();
      const modal = document.getElementById('modal-site-confirm');
      expect(modal.style.display).toBe('flex');
      expect(document.getElementById('site-confirm-desc').textContent).toContain('may be signed out');

      document.getElementById('btn-confirm-site-action').click();
      await new Promise((resolve) => setTimeout(resolve, 20));

      expect(cleared).toEqual({ host: 'example.com', containerId: 'none', categories: ['cookies'] });
      expect(document.querySelectorAll('#site-settings-list .card-row')).toHaveLength(1);

      // Switching containers loads that container's own site list and hides
      // the shared browser history category.
      containerSelect.value = 'work';
      containerSelect.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(requestedContainers[requestedContainers.length - 1]).toBe('work');
      expect(document.querySelectorAll('#site-settings-list .card-row')).toHaveLength(1);

      document.querySelector('.site-settings-row [data-site-open]').click();
      const workDetail = document.getElementById('site-settings-detail');
      expect(workDetail.textContent).toContain('work.test');
      expect(workDetail.textContent).not.toContain('Visit history');

      document.getElementById('btn-clear-all-site-data').click();
      expect(modal.style.display).toBe('flex');
      expect(document.getElementById('site-confirm-title').textContent).toContain('Work');
      document.getElementById('btn-confirm-site-action').click();
      await new Promise((resolve) => setTimeout(resolve, 20));

      expect(clearAllContainerId).toBe('work');
      expect(document.querySelectorAll('#site-settings-list .card-row')).toHaveLength(0);
      expect(document.getElementById('site-settings-empty').style.display).toBe('flex');
    } finally {
      dom.window.close();
    }
  });
});

describe('Toolbar Layout Validation and Invariants', () => {
  const { validateToolbarLayout, DEFAULT_TOOLBAR_LAYOUT, getDefaultSettings } = require('../../napture/settings-ui');

  it('provides standard default toolbar layout with address-container and correct order', () => {
    expect(Array.isArray(DEFAULT_TOOLBAR_LAYOUT)).toBe(true);
    expect(DEFAULT_TOOLBAR_LAYOUT.map(i => i.id)).toEqual([
      'home-btn',
      'sep-1',
      'back-btn',
      'forward-btn',
      'reload-btn',
      'margin-1',
      'address-container'
    ]);
    const defaults = getDefaultSettings();
    expect(defaults.dynamicBackground).toBe(true);
    expect(defaults.memorySaver).toBe(true);
    expect(defaults.memoryTarget).toBe(1500);
  });

  it('re-inserts address-container if missing from custom layout', () => {
    const customLayout = [
      { id: 'back-btn', type: 'system', name: 'Back Button' },
      { id: 'forward-btn', type: 'system', name: 'Forward Button' }
    ];
    const validated = validateToolbarLayout(customLayout);
    const hasAddress = validated.some(i => i.id === 'address-container');
    expect(hasAddress).toBe(true);
    expect(validated.length).toBe(3);
  });

  it('deduplicates address-container and system buttons', () => {
    const duplicateLayout = [
      { id: 'address-container', type: 'system' },
      { id: 'back-btn', type: 'system' },
      { id: 'back-btn', type: 'system' },
      { id: 'address-container', type: 'system' }
    ];
    const validated = validateToolbarLayout(duplicateLayout);
    const addressCount = validated.filter(i => i.id === 'address-container').length;
    const backCount = validated.filter(i => i.id === 'back-btn').length;
    expect(addressCount).toBe(1);
    expect(backCount).toBe(1);
  });

  it('normalizes spacer type to margin and preserves custom links and separators', () => {
    const layout = [
      { id: 'spacer-1', type: 'spacer', name: 'Spacer' },
      { id: 'address-container', type: 'system', name: 'Address Bar' },
      { id: 'link-1', type: 'link', name: 'GitHub', url: 'https://github.com' },
      { id: 'sep-1', type: 'separator', name: 'Separator' }
    ];
    const validated = validateToolbarLayout(layout);
    expect(validated[0].type).toBe('margin');
    expect(validated[1].id).toBe('address-container');
    expect(validated[2].url).toBe('https://github.com');
    expect(validated[3].type).toBe('separator');
  });

  it('assigns unique IDs to colliding non-system item IDs', () => {
    const layout = [
      { id: 'custom-link', type: 'link', name: 'Link 1', url: 'https://1.com' },
      { id: 'custom-link', type: 'link', name: 'Link 2', url: 'https://2.com' },
      { id: 'address-container', type: 'system' }
    ];
    const validated = validateToolbarLayout(layout);
    expect(validated[0].id).toBe('custom-link');
    expect(validated[1].id).not.toBe('custom-link');
    expect(validated[1].id.startsWith('link-')).toBe(true);
  });

  it('returns default layout on invalid or empty input', () => {
    expect(validateToolbarLayout(null)).toEqual(DEFAULT_TOOLBAR_LAYOUT);
    expect(validateToolbarLayout(undefined)).toEqual(DEFAULT_TOOLBAR_LAYOUT);
    expect(validateToolbarLayout([])).toEqual(DEFAULT_TOOLBAR_LAYOUT);
    expect(validateToolbarLayout('not an array')).toEqual(DEFAULT_TOOLBAR_LAYOUT);
  });
});

describe('Settings UI Client Script Validation', () => {
  it('generates client-side script with zero syntax errors and valid AST', () => {
    const { buildSettingsPage } = require('../../napture/settings-ui');
    const html = inlinePageScripts(buildSettingsPage());

    const scriptCode = releaseNotesScript + '\n' + settingsScript;
    expect(() => {
      new vm.Script(scriptCode);
    }).not.toThrow();
  });

  it('does not contain un-interpolated t(...) token calls in generated client script', () => {
    const { buildSettingsPage } = require('../../napture/settings-ui');
    const html = inlinePageScripts(buildSettingsPage());

    const scriptCode = releaseNotesScript + '\n' + settingsScript;
    expect(scriptCode).not.toContain("t('snippet_label')");
    expect(scriptCode).not.toContain("t('description_label')");
    expect(scriptCode).not.toContain("t('url_label')");
  });

  it('keeps the leading dot inside the snippet key field', () => {
    const { buildSettingsPage } = require('../../napture/settings-ui');
    const html = buildSettingsPage({
      snippets: JSON.stringify([{ snippet: 'yt', description: 'youtube', url: 'https://youtube.com' }])
    });

    const scriptCode = releaseNotesScript + '\n' + settingsScript;
    expect(() => new vm.Script(scriptCode)).not.toThrow();
    // The dot is part of the field value, not a separate decorative span.
    expect(scriptCode).toContain('snippetFieldValue(key)');
    expect(scriptCode).toContain('function stripSnippetDots');
    expect(scriptCode).not.toContain('snippet-dot-prefix');
    expect(scriptCode).toContain('snippet-key-input');
    expect(scriptCode).toContain("'.mail'");
  });

  it('renders No snippets set! when snippets list is empty', () => {
    const { buildSettingsPage } = require('../../napture/settings-ui');
    const html = inlinePageScripts(buildSettingsPage());

    expect(html).toContain('No snippets set!');
  });
});

describe('Memory Saver Migration Logic', () => {
  it('re-enables the rebuilt saver for profiles left on the old 0.20 defaults', () => {
    const store = new Map();
    const getSetting = (k, def) => store.has(k) ? store.get(k) : def;
    const setSetting = (k, v) => store.set(k, v);

    // 0.20 force-disabled the old implementation and left the old target.
    setSetting('memorySaver_v20_migrated', true);
    setSetting('memorySaver', false);
    // The range input persists its value as a string.
    setSetting('memoryTarget', '700');

    // Simulate the current startup migration check
    if (!getSetting('memorySaver_v22_migrated', false)) {
      if (getSetting('memorySaver_v20_migrated', false) && Number(getSetting('memoryTarget', 1500)) === 700) {
        setSetting('memorySaver', true);
        setSetting('memoryTarget', 1500);
      }
      setSetting('memorySaver_v22_migrated', true);
    }

    expect(getSetting('memorySaver', false)).toBe(true);
    expect(getSetting('memoryTarget', 0)).toBe(1500);
    expect(getSetting('memorySaver_v22_migrated', false)).toBe(true);
  });

  it('preserves a user-tuned memory target when migrating', () => {
    const store = new Map();
    const getSetting = (k, def) => store.has(k) ? store.get(k) : def;
    const setSetting = (k, v) => store.set(k, v);

    setSetting('memorySaver_v20_migrated', true);
    setSetting('memorySaver', false);
    setSetting('memoryTarget', 3000);

    if (!getSetting('memorySaver_v22_migrated', false)) {
      if (getSetting('memorySaver_v20_migrated', false) && getSetting('memoryTarget', 1500) === 700) {
        setSetting('memorySaver', true);
        setSetting('memoryTarget', 1500);
      }
      setSetting('memorySaver_v22_migrated', true);
    }

    expect(getSetting('memorySaver', false)).toBe(false);
    expect(getSetting('memoryTarget', 0)).toBe(3000);
  });
});

describe('Widevine DRM status row', () => {
  const renderSettings = async (status) => {
    const { buildSettingsPage } = require('../../napture/settings-ui');
    const api = {
      getDrmStatus: jest.fn().mockResolvedValue(status),
      getSettings: () => Promise.resolve({}),
      getContainers: () => Promise.resolve({ containers: [], sites: {} }),
      extensionsList: () => Promise.resolve([])
    };
    const dom = new JSDOM(inlinePageScripts(buildSettingsPage()), {
      runScripts: 'dangerously',
      pretendToBeVisual: true,
      beforeParse(window) {
        window.naptureAPI = new Proxy(api, {
          get(target, prop) {
            if (prop in target) return target[prop];
            return () => Promise.resolve(null);
          }
        });
        window.scrollTo = () => {};
      }
    });
    await new Promise((resolve) => setTimeout(resolve, 100));
    return dom;
  };

  it('renders a live status row in the About section', () => {
    const { buildSettingsPage } = require('../../napture/settings-ui');
    const html = inlinePageScripts(buildSettingsPage());

    expect(html).toContain('id="widevine-status-desc"');
    expect(html).toContain('id="badge-widevine-status"');
    expect(html).toContain('id="widevine-help"');
    expect(html).toContain('id="widevine-help-title"');
    expect(html).toContain('id="widevine-help-body"');
    expect(html).toContain('Widevine DRM');
  });

  it('shows the installed CDM version and available EME', async () => {
    const dom = await renderSettings({
      version: '4.10.3112.0',
      source: 'component-updater',
      platform: 'win32',
      disabled: false,
      pending: false,
      eme: { supported: true, keySystem: 'com.widevine.alpha' }
    });

    try {
      const document = dom.window.document;
      const desc = document.getElementById('widevine-status-desc');
      const badge = document.getElementById('badge-widevine-status');
      expect(desc.textContent).toContain('CDM 4.10.3112.0');
      expect(desc.textContent).toContain('Protected playback (EME) is available');
      expect(badge.textContent).toBe('Available');
      expect(badge.classList.contains('success')).toBe(true);
      expect(document.getElementById('widevine-help').style.display).toBe('none');
    } finally {
      dom.window.close();
    }
  });

  it('explains when the CDM is missing and EME is unavailable', async () => {
    const dom = await renderSettings({
      version: null,
      platform: 'win32',
      disabled: false,
      pending: false,
      eme: { supported: false, error: 'NotSupportedError' }
    });

    try {
      const document = dom.window.document;
      const desc = document.getElementById('widevine-status-desc');
      const badge = document.getElementById('badge-widevine-status');
      expect(desc.textContent).toContain('CDM not installed');
      expect(desc.textContent).toContain('NotSupportedError');
      expect(badge.textContent).toBe('Unavailable');
      expect(badge.classList.contains('error')).toBe(true);
      expect(document.getElementById('widevine-help').style.display).toBe('block');
      expect(document.getElementById('widevine-help-title').textContent).toBe('How to fix this on Windows');
      const helpText = document.getElementById('widevine-help-body').textContent;
      expect(helpText).toContain('Windows Defender Firewall');
      expect(helpText).toContain('NAPTURE_WIDEVINE_CDM_PATH');
    } finally {
      dom.window.close();
    }
  });

  it('shows macOS-specific fixes', async () => {
    const dom = await renderSettings({
      version: null,
      platform: 'darwin',
      disabled: false,
      pending: false,
      eme: { supported: false, error: 'NotSupportedError' }
    });

    try {
      const document = dom.window.document;
      expect(document.getElementById('widevine-help-title').textContent).toBe('How to fix this on macOS');
      const helpText = document.getElementById('widevine-help-body').textContent;
      expect(helpText).toContain('Privacy & Security');
      expect(helpText).toContain('library-validation entitlement');
    } finally {
      dom.window.close();
    }
  });

  it('reports when Widevine is disabled by the environment', async () => {
    const dom = await renderSettings({ version: null, platform: 'win32', disabled: true, pending: false });

    try {
      const document = dom.window.document;
      expect(document.getElementById('widevine-status-desc').textContent).toContain('NAPTURE_DISABLE_WIDEVINE');
      expect(document.getElementById('badge-widevine-status').textContent).toBe('Disabled');
      expect(document.getElementById('widevine-help-title').textContent).toBe('How to fix this on Windows');
      expect(document.getElementById('widevine-help-body').textContent).toContain('Environment Variables');
    } finally {
      dom.window.close();
    }
  });
});

describe('Settings Software Updater UI & Invariants', () => {
  it('renders software update card, version badge, check update button, and progress elements', () => {
    const { buildSettingsPage } = require('../../napture/settings-ui');
    const html = inlinePageScripts(buildSettingsPage());

    expect(html).toContain('id="btn-check-update"');
    expect(html).toContain('id="btn-check-update-text"');
    expect(html).toContain('id="update-card-status"');
    expect(html).toContain('id="update-card-notes"');
    expect(html).toContain('id="update-card-progress"');
    expect(html).toContain('id="update-progress-status"');
    expect(html).toContain('id="update-progress-percent"');
    expect(html).toContain('id="update-progress-bar-inner"');
    expect(html).toContain('class="update-version-badge"');

    // The refresh glyph is an icon inside the primary button. Giving the SVG
    // the .nb-btn class painted it as a second, dark button around the icon.
    const updateIcon = html.match(/<svg[^>]*class="update-icon"[^>]*>/);
    expect(updateIcon).not.toBeNull();
    expect(updateIcon[0]).not.toContain('nb-btn');
  });

  it('handles update checking when an update is available', async () => {
    const { buildSettingsPage } = require('../../napture/settings-ui');
    const html = inlinePageScripts(buildSettingsPage());
    const scriptCode = releaseNotesScript + '\n' + settingsScript;

    const mockClasses = (initial = []) => {
      const set = new Set(initial);
      return {
        add: (c) => set.add(c),
        remove: (c) => set.delete(c),
        contains: (c) => set.has(c)
      };
    };

    let clickHandler = null;
    const btnCheckUpdate = {
      disabled: false,
      dataset: {},
      classList: mockClasses(['btn', 'btn-primary']),
      addEventListener: jest.fn((evt, fn) => {
        if (evt === 'click') clickHandler = fn;
      })
    };
    const btnCheckUpdateText = { textContent: 'Check for Updates' };
    const updateCardStatus = { innerHTML: '', textContent: '' };
    const updateCardNotes = { style: { display: 'none' }, innerHTML: '' };
    const updateCardProgress = { style: { display: 'none' } };

    const mockElements = {
      // The page script reads its values from the JSON block in the page.
      'page-data': { textContent: pageDataJson() },
      'btn-check-update': btnCheckUpdate,
      'btn-check-update-text': btnCheckUpdateText,
      'update-card-status': updateCardStatus,
      'update-card-notes': updateCardNotes,
      'update-card-progress': updateCardProgress
    };

    let checkUpdatesCalled = false;
    let installUpdateCalled = false;

    const mockContext = {
      document: {
        getElementById: (id) => mockElements[id] || {
          style: {},
          classList: mockClasses(),
          addEventListener: jest.fn(),
          appendChild: jest.fn(),
          querySelectorAll: () => [],
          querySelector: () => null
        },
        createElement: () => ({
          style: {},
          dataset: {},
          classList: mockClasses(),
          appendChild: jest.fn(),
          textContent: ''
        }),
        querySelectorAll: () => [],
        querySelector: () => null,
        addEventListener: jest.fn(),
        body: { classList: mockClasses() }
      },
      window: {
        addEventListener: jest.fn(),
        removeEventListener: jest.fn(),
        location: { hash: '' },
        naptureAPI: {
          getAllSettings: jest.fn().mockResolvedValue({}),
          checkForUpdates: jest.fn().mockImplementation(async () => {
            checkUpdatesCalled = true;
            return {
              updateAvailable: true,
              version: '1.2.0',
              release_notes: '## What changed\n\n- **Faster** *tabs* with `code`\n- [Docs](https://example.com)\n\n```chart\n{"type":"bar","title":"Startup time","unit":"ms","labels":["1.1","1.2"],"values":[820,640]}\n```',
              download_size: 104857600
            };
          }),
          installUpdate: jest.fn().mockImplementation(async () => {
            installUpdateCalled = true;
            return { success: true };
          })
        }
      },
      setTimeout: (fn) => setTimeout(fn, 0),
      clearTimeout: (id) => clearTimeout(id),
      setInterval: () => 123,
      clearInterval: () => {},
      navigator: { userAgent: 'Napture' },
      console: { log: () => {}, warn: () => {}, error: () => {} }
    };

    vm.createContext(mockContext);
    vm.runInContext(scriptCode, mockContext);

    expect(clickHandler).toBeDefined();

    // 1. First click: check for updates
    clickHandler();
    await new Promise((r) => setTimeout(r, 50));

    expect(checkUpdatesCalled).toBe(true);
    expect(btnCheckUpdate.dataset.action).toBe('install');
    expect(btnCheckUpdateText.textContent).toBe('Install and Update');
    expect(btnCheckUpdate.classList.contains('btn-success')).toBe(true);
    expect(updateCardStatus.innerHTML).toContain('Version 1.2.0 is ready (100.0 MB · about 20s at 5.0 MB/s). Napture will restart and reopen your tabs.');
    expect(updateCardNotes.style.display).toBe('block');
    expect(updateCardNotes.innerHTML).toContain('<h4>What changed</h4>');
    expect(updateCardNotes.innerHTML).toContain('<strong>Faster</strong>');
    expect(updateCardNotes.innerHTML).toContain('<em>tabs</em>');
    expect(updateCardNotes.innerHTML).toContain('<code>code</code>');
    expect(updateCardNotes.innerHTML).toContain('data-external-url="https://example.com"');
    expect(updateCardNotes.innerHTML).not.toContain('**Faster**');
    // Charts in the What's new notes render as scalable inline SVG.
    expect(updateCardNotes.innerHTML).toContain('<figure class="release-chart release-chart-bar">');
    expect(updateCardNotes.innerHTML).toContain('class="release-chart-svg"');
    expect(updateCardNotes.innerHTML).toContain('Startup time (ms)');
    expect(updateCardNotes.innerHTML).not.toContain('```chart');

    // 2. Second click: install and restart
    clickHandler();
    await new Promise((r) => setTimeout(r, 50));

    expect(installUpdateCalled).toBe(true);
    expect(btnCheckUpdate.disabled).toBe(true);
    expect(btnCheckUpdateText.textContent).toBe('Installing...');
    expect(updateCardStatus.innerHTML).toContain('Downloading the update package...');
  });

  it('handles update checking when Napture is already up to date', async () => {
    const { buildSettingsPage } = require('../../napture/settings-ui');
    const html = inlinePageScripts(buildSettingsPage());
    const scriptCode = releaseNotesScript + '\n' + settingsScript;

    const mockClasses = (initial = []) => {
      const set = new Set(initial);
      return {
        add: (c) => set.add(c),
        remove: (c) => set.delete(c),
        contains: (c) => set.has(c)
      };
    };

    let clickHandler = null;
    const btnCheckUpdate = {
      disabled: false,
      dataset: {},
      classList: mockClasses(['btn', 'btn-primary']),
      addEventListener: jest.fn((evt, fn) => {
        if (evt === 'click') clickHandler = fn;
      })
    };
    const btnCheckUpdateText = { textContent: 'Check for Updates' };
    const updateCardStatus = { innerHTML: '', textContent: '' };
    const updateCardNotes = { style: { display: 'none' }, innerHTML: '' };
    const updateCardProgress = { style: { display: 'none' } };

    const mockElements = {
      // The page script reads its values from the JSON block in the page.
      'page-data': { textContent: pageDataJson() },
      'btn-check-update': btnCheckUpdate,
      'btn-check-update-text': btnCheckUpdateText,
      'update-card-status': updateCardStatus,
      'update-card-notes': updateCardNotes,
      'update-card-progress': updateCardProgress
    };

    const mockContext = {
      document: {
        getElementById: (id) => mockElements[id] || {
          style: {},
          classList: mockClasses(),
          addEventListener: jest.fn(),
          appendChild: jest.fn(),
          querySelectorAll: () => [],
          querySelector: () => null
        },
        createElement: () => ({
          style: {},
          dataset: {},
          classList: mockClasses(),
          appendChild: jest.fn(),
          textContent: ''
        }),
        querySelectorAll: () => [],
        querySelector: () => null,
        addEventListener: jest.fn(),
        body: { classList: mockClasses() }
      },
      window: {
        addEventListener: jest.fn(),
        removeEventListener: jest.fn(),
        location: { hash: '' },
        naptureAPI: {
          getAllSettings: jest.fn().mockResolvedValue({}),
          checkForUpdates: jest.fn().mockResolvedValue({ updateAvailable: false })
        }
      },
      setTimeout: (fn) => setTimeout(fn, 0),
      clearTimeout: (id) => clearTimeout(id),
      setInterval: () => 123,
      clearInterval: () => {},
      navigator: { userAgent: 'Napture' },
      console: { log: () => {}, warn: () => {}, error: () => {} }
    };

    vm.createContext(mockContext);
    vm.runInContext(scriptCode, mockContext);

    clickHandler();
    await new Promise((r) => setTimeout(r, 50));

    expect(btnCheckUpdate.dataset.action).toBeUndefined();
    expect(btnCheckUpdate.classList.contains('btn-primary')).toBe(true);
    expect(btnCheckUpdateText.textContent).toBe('Check for Updates');
    expect(updateCardStatus.innerHTML).toContain('Napture is up to date');
  });
});

describe('Toolbar panel layouts', () => {
  const { PANEL_LAYOUT_THEMES } = require('../../napture/panel-layout-themes');

  beforeEach(() => {
    jest.resetModules();
  });

  it('removes the Show Full URL setting from Toolbar Settings', () => {
    const { buildSettingsPage } = require('../../napture/settings-ui');
    const html = inlinePageScripts(buildSettingsPage());

    expect(html).not.toContain('id="setting-showFullUrl"');
    expect(html).not.toContain('Show Full URL in Address Display');
    expect(html).not.toContain("'setting-showFullUrl': 'showFullUrl'");

    // The per-widget URL display option still owns the underlying setting.
    expect(html).toContain('id="setting-inlineAutocomplete"');
  });

  it('renders a simple layout preset selector with basic names', () => {
    const { buildSettingsPage } = require('../../napture/settings-ui');
    const html = inlinePageScripts(buildSettingsPage());

    expect(PANEL_LAYOUT_THEMES.map((preset) => preset.name)).toEqual([
      'Tab strip with toolbar and bookmarks',
      'Sidebar for tabs with linkbar at top',
      'Sidebar for tabs with top linkbar'
    ]);

    expect(html).toContain('id="panel-layout-preset"');
    for (const preset of PANEL_LAYOUT_THEMES) {
      expect(html).toContain('<option value="' + preset.id + '">' + preset.name + '</option>');
    }

    // The old card gallery, preview artwork and confirmation dialog are gone.
    expect(html).not.toContain('data-panel-layout-theme');
    expect(html).not.toContain('layout-theme-preview');
    expect(html).not.toContain('lp-frame');
    expect(html).not.toContain('modal-panel-layout-confirm');

    // The selector is the first thing in the Toolbar section, before the old settings.
    expect(html.indexOf('id="panel-layout-preset"')).toBeLessThan(html.indexOf('id="setting-homeUrl"'));
  });

  it('keeps every preset structurally valid for the panel engine', () => {
    for (const theme of PANEL_LAYOUT_THEMES) {
      const panels = theme.layout.panels;
      const widgets = panels.reduce((list, panel) => list.concat(panel.widgets), []);
      const ids = widgets.map((widget) => widget.id);

      expect(theme.layout.version).toBe(4);
      expect(panels.some((panel) => panel.id === 'panel-top')).toBe(true);
      expect(ids).toContain('brand-menu-btn');
      expect(ids).toContain('address-container');
      expect(new Set(ids).size).toBe(ids.length);

      // Templates carry the bookmark widget configuration, so applying one
      // restores its display mode rather than leaving the default implicit.
      for (const widget of widgets.filter((candidate) => candidate.id === 'bookmarks')) {
        expect(['full', 'icons']).toContain(widget.display);
      }

      if (theme.id === 'chrome') {
        expect(panels.some((panel) => panel.id === 'panel-sidebar')).toBe(false);
        expect(panels.filter((panel) => panel.edge === 'top')).toHaveLength(3);
        expect(ids).toContain('pinned');
        expect(ids).toContain('bookmarks');
        expect(widgets.find((widget) => widget.id === 'address-container'))
          .toMatchObject({ width: 692, showFullUrl: true });
        expect(widgets.find((widget) => widget.id === 'bookmarks'))
          .toMatchObject({ width: 209, display: 'full', folderHoverOpen: true, openFolderInMenu: true });
      } else {
        expect(panels.find((panel) => panel.id === 'panel-sidebar').edge).toBe('left');
      }
    }
  });

  it('ships the tuned Chrome layout with Active Widgets in the toolbar', () => {
    const chrome = PANEL_LAYOUT_THEMES.find((theme) => theme.id === 'chrome');
    expect(chrome).toBeTruthy();

    const toolbar = chrome.layout.panels.find((panel) => panel.id === 'panel-top');
    expect(toolbar.widgets.map((widget) => widget.id)).toEqual([
      'back-btn', 'forward-btn', 'reload-btn', 'spacer-mxcnkqlx-94', 'home-btn',
      'address-container', 'extensions', 'chrome-toolbar-spacer', 'active-widgets', 'downloads-btn', 'history-btn'
    ]);
  });

  it('ships the tuned Arc layout with navigation and bottom actions in the left panel', () => {
    const arc = PANEL_LAYOUT_THEMES.find((theme) => theme.id === 'arc');
    expect(arc).toBeTruthy();

    const top = arc.layout.panels.find((panel) => panel.id === 'panel-top');
    const sidebar = arc.layout.panels.find((panel) => panel.id === 'panel-sidebar');
    expect(top).toMatchObject({ edge: 'top', thickness: 38, border: false, sidebarCutoff: true });
    expect(top.widgets.map((widget) => widget.id)).toEqual([
      'brand-menu-btn', 'arc-top-spacer', 'window-controls'
    ]);
    expect(sidebar).toMatchObject({ edge: 'left', thickness: 300, border: false });
    expect(sidebar.widgets.map((widget) => widget.id)).toEqual([
      'back-btn', 'forward-btn', 'arc-nav-spacer', 'reload-btn', 'address-container',
      'pinned', 'bookmarks', 'tabs', 'active-widgets', 'downloads-btn', 'arc-bottom-spacer', 'newtab-btn'
    ]);
  });

  it('ships the tuned Napture layout with toolbar navigation and bottom actions in the left panel', () => {
    const napture = PANEL_LAYOUT_THEMES.find((theme) => theme.id === 'napture');
    expect(napture).toBeTruthy();

    const top = napture.layout.panels.find((panel) => panel.id === 'panel-top');
    const sidebar = napture.layout.panels.find((panel) => panel.id === 'panel-sidebar');
    expect(top).toMatchObject({ edge: 'top', thickness: 48, border: false });
    expect(top.widgets.map((widget) => widget.id)).toEqual([
      'brand-menu-btn', 'collapse-mxtvrbvr-468', 'back-btn', 'forward-btn', 'reload-btn',
      'napture-nav-spacer', 'home-btn', 'address-container', 'napture-top-spacer',
      'extensions', 'sep-mxtvqr6h-467', 'window-controls'
    ]);
    expect(top.widgets.find((widget) => widget.id === 'collapse-mxtvrbvr-468'))
      .toMatchObject({ type: 'collapse', panelId: 'panel-sidebar' });
    expect(top.widgets.find((widget) => widget.id === 'address-container'))
      .toMatchObject({ showFullUrl: true });
    expect(sidebar).toMatchObject({ edge: 'left', thickness: 240, border: false });
    expect(sidebar.widgets.map((widget) => widget.id)).toEqual([
      'pinned', 'napture-sidebar-separator', 'bookmarks', 'tabs', 'active-widgets', 'newtab-btn',
      'napture-bottom-spacer-a', 'history-btn', 'napture-bottom-spacer-b', 'downloads-btn'
    ]);
    expect(sidebar.widgets.find((widget) => widget.id === 'bookmarks'))
      .toMatchObject({ display: 'full', folderHoverOpen: true, openFolderInMenu: true });
  });


  it('applies the chosen layout immediately and clears the selector', async () => {
    const savedSettings = [];
    const api = {
      saveSetting: (key, value) => {
        savedSettings.push({ key, value });
        return Promise.resolve(true);
      },
      getSettings: () => Promise.resolve({}),
      extensionsList: () => Promise.resolve([]),
      onExtensionsChanged: () => () => {},
      onSettingChanged: () => () => {},
      onSettingsNavigate: () => () => {},
      onBrowserDataImported: () => () => {},
      isDefaultBrowser: () => Promise.resolve(false),
      checkForUpdates: () => Promise.resolve({ updateAvailable: false })
    };

    const dom = new JSDOM(inlinePageScripts(buildPage()), {
      runScripts: 'dangerously',
      pretendToBeVisual: true,
      beforeParse(window) {
        window.naptureAPI = new Proxy(api, {
          get(target, prop) {
            if (prop in target) return target[prop];
            return () => Promise.resolve(null);
          }
        });
        window.scrollTo = () => {};
      }
    });

    function buildPage() {
      return require('../../napture/settings-ui').buildSettingsPage();
    }

    try {
      await new Promise((resolve) => setTimeout(resolve, 50));
      const document = dom.window.document;
      const select = document.getElementById('panel-layout-preset');
      expect(select).not.toBeNull();
      expect(select.value).toBe('');

      select.value = 'napture';
      select.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
      await new Promise((resolve) => setTimeout(resolve, 30));

      expect(savedSettings).toHaveLength(1);
      expect(savedSettings[0].key).toBe('panelLayout');

      const layout = JSON.parse(savedSettings[0].value);
      expect(layout.version).toBe(4);
      expect(layout.panels.map((panel) => panel.id)).toEqual(['panel-top', 'panel-sidebar']);
      expect(layout.panels[0].widgets.some((widget) => widget.id === 'address-container')).toBe(true);
      expect(layout.panels[0].widgets.some((widget) => widget.id === 'brand-menu-btn')).toBe(true);
      expect(layout.panels[1].widgets.some((widget) => widget.id === 'pinned')).toBe(true);
      expect(select.value).toBe('');
      expect(select.disabled).toBe(false);
    } finally {
      dom.window.close();
    }
  });
});


describe('Saved panel layouts', () => {
  beforeEach(() => {
    jest.resetModules();
  });

  function buildPage() {
    return require('../../napture/settings-ui').buildSettingsPage();
  }

  function bootPage(api) {
    return new JSDOM(inlinePageScripts(buildPage()), {
      runScripts: 'dangerously',
      pretendToBeVisual: true,
      beforeParse(window) {
        window.naptureAPI = new Proxy(api, {
          get(target, prop) {
            if (prop in target) return target[prop];
            return () => Promise.resolve(null);
          }
        });
        window.scrollTo = () => {};
      }
    });
  }

  it('sanitizes stored layouts and keeps only complete ones', () => {
    const { sanitizeCustomPanelLayouts } = require('../../napture/settings-ui');

    expect(sanitizeCustomPanelLayouts('[]')).toEqual([]);
    expect(sanitizeCustomPanelLayouts('not json')).toEqual([]);
    expect(sanitizeCustomPanelLayouts(null)).toEqual([]);

    const layout = { version: 4, panels: [{ id: 'panel-top', edge: 'top', widgets: [] }] };
    const sanitized = sanitizeCustomPanelLayouts(JSON.stringify([
      { id: 'work', name: ' Work ', layout: layout },
      { id: 'work', name: 'Duplicate id', layout: layout },
      { id: 'empty', name: 'No layout' },
      { id: 'nameless', layout: layout },
      null
    ]));

    expect(sanitized.map((entry) => entry.name)).toEqual(['Work', 'Duplicate id']);
    expect(sanitized[0].layout).toEqual(layout);
    // A repeated id is renamed instead of dropped, so no saved layout is lost.
    expect(sanitized[1].id).toBe('work-copy');
  });

  it('renders a save control and the stored layouts in Toolbar Settings', () => {
    const { buildSettingsPage } = require('../../napture/settings-ui');
    const layout = { version: 4, panels: [{ id: 'panel-top', edge: 'top', widgets: [] }] };
    require('../../napture/db/history').getAllSettings.mockReturnValue({
      customPanelLayouts: JSON.stringify([{ id: 'mine', name: 'My layout', layout: layout }])
    });

    const html = inlinePageScripts(buildSettingsPage());

    expect(html).toContain('id="custom-layout-name"');
    expect(html).toContain('id="btn-save-custom-layout"');
    expect(html).toContain('id="custom-layouts-list"');
    expect(html).toContain('SAVED_PANEL_LAYOUTS');
    expect(html).toContain('My layout');
    // Saved layouts sit in the Toolbar section, before the older toolbar rows.
    expect(html.indexOf('id="custom-layouts-list"')).toBeLessThan(html.indexOf('id="setting-homeUrl"'));
    require('../../napture/db/history').getAllSettings.mockReturnValue({});
  });

  it('saves the live layout under a name and applies it back', async () => {
    const savedSettings = [];
    const liveLayout = {
      version: 4,
      panels: [
        { id: 'panel-top', edge: 'top', thickness: 44, widgets: [{ id: 'brand-menu-btn', type: 'brand', enabled: true }] },
        { id: 'panel-sidebar', edge: 'right', thickness: 260, widgets: [
          { id: 'tabs', type: 'tabs', enabled: true },
          { id: 'bookmarks', type: 'bookmarks', enabled: true, display: 'icons', width: 320 }
        ] }
      ]
    };
    const api = {
      saveSetting: (key, value) => {
        savedSettings.push({ key, value });
        return Promise.resolve(true);
      },
      getSettings: () => Promise.resolve({ panelLayout: JSON.stringify(liveLayout) }),
      extensionsList: () => Promise.resolve([]),
      onExtensionsChanged: () => () => {},
      onSettingChanged: () => () => {},
      onSettingsNavigate: () => () => {},
      onBrowserDataImported: () => () => {},
      isDefaultBrowser: () => Promise.resolve(false),
      checkForUpdates: () => Promise.resolve({ updateAvailable: false })
    };

    const dom = bootPage(api);
    try {
      await new Promise((resolve) => setTimeout(resolve, 50));
      const document = dom.window.document;

      expect(document.getElementById('custom-layouts-list').textContent).toContain('No saved layouts yet');

      document.getElementById('custom-layout-name').value = 'Wide sidebar';
      document.getElementById('btn-save-custom-layout').click();
      await new Promise((resolve) => setTimeout(resolve, 40));

      const stored = savedSettings.find((entry) => entry.key === 'customPanelLayouts');
      expect(stored).toBeTruthy();
      const entries = JSON.parse(stored.value);
      expect(entries).toHaveLength(1);
      expect(entries[0].name).toBe('Wide sidebar');
      // The saved copy is the live layout, including a moved sidebar.
      expect(entries[0].layout.panels[1].edge).toBe('right');
      // Widget configuration travels with the saved layout.
      expect(entries[0].layout.panels[1].widgets.find((widget) => widget.id === 'bookmarks'))
        .toMatchObject({ display: 'icons', width: 320 });

      const row = document.querySelector('[data-saved-layout-id]');
      expect(row).not.toBeNull();
      expect(row.textContent).toContain('Wide sidebar');

      row.querySelector('[data-apply-saved-layout]').click();
      await new Promise((resolve) => setTimeout(resolve, 40));
      const applied = savedSettings.filter((entry) => entry.key === 'panelLayout').pop();
      expect(JSON.parse(applied.value).panels[1].edge).toBe('right');
      expect(JSON.parse(applied.value).panels[1].widgets.find((widget) => widget.id === 'bookmarks'))
        .toMatchObject({ display: 'icons', width: 320 });
    } finally {
      dom.window.close();
    }
  });

  it('replaces a layout saved under the same name and can delete it', async () => {
    const savedSettings = [];
    const api = {
      saveSetting: (key, value) => {
        savedSettings.push({ key, value });
        return Promise.resolve(true);
      },
      getSettings: () => Promise.resolve({}),
      extensionsList: () => Promise.resolve([]),
      onExtensionsChanged: () => () => {},
      onSettingChanged: () => () => {},
      onSettingsNavigate: () => () => {},
      onBrowserDataImported: () => () => {},
      isDefaultBrowser: () => Promise.resolve(false),
      checkForUpdates: () => Promise.resolve({ updateAvailable: false })
    };

    const dom = bootPage(api);
    try {
      await new Promise((resolve) => setTimeout(resolve, 50));
      const document = dom.window.document;
      const nameInput = document.getElementById('custom-layout-name');
      const saveButton = document.getElementById('btn-save-custom-layout');

      nameInput.value = 'Compact';
      saveButton.click();
      await new Promise((resolve) => setTimeout(resolve, 40));
      nameInput.value = 'Compact';
      saveButton.click();
      await new Promise((resolve) => setTimeout(resolve, 40));

      let entries = JSON.parse(savedSettings.filter((entry) => entry.key === 'customPanelLayouts').pop().value);
      expect(entries).toHaveLength(1);

      document.querySelector('[data-delete-saved-layout]').click();
      await new Promise((resolve) => setTimeout(resolve, 40));
      entries = JSON.parse(savedSettings.filter((entry) => entry.key === 'customPanelLayouts').pop().value);
      expect(entries).toEqual([]);
      expect(document.getElementById('custom-layouts-list').textContent).toContain('No saved layouts yet');
    } finally {
      dom.window.close();
    }
  });
});

describe('Settings sidebar selection', () => {
  beforeEach(() => {
    jest.resetModules();
  });

  it('moves aria-current with the selected section', async () => {
    const { buildSettingsPage } = require('../../napture/settings-ui');
    const api = {
      getSettings: () => Promise.resolve({}),
      extensionsList: () => Promise.resolve([]),
      onExtensionsChanged: () => () => {},
      onSettingChanged: () => () => {},
      onSettingsNavigate: () => () => {},
      onBrowserDataImported: () => () => {},
      isDefaultBrowser: () => Promise.resolve(false),
      checkForUpdates: () => Promise.resolve({ updateAvailable: false })
    };

    const dom = new JSDOM(inlinePageScripts(buildSettingsPage()), {
      runScripts: 'dangerously',
      pretendToBeVisual: true,
      beforeParse(window) {
        window.naptureAPI = new Proxy(api, {
          get(target, prop) {
            if (prop in target) return target[prop];
            return () => Promise.resolve(null);
          }
        });
        window.scrollTo = () => {};
      }
    });

    try {
      await new Promise((resolve) => setTimeout(resolve, 50));
      const document = dom.window.document;
      const appearance = document.querySelector('.nb-nav__item[data-target="appearance"]');
      const toolbar = document.querySelector('.nb-nav__item[data-target="toolbar"]');

      expect(appearance.getAttribute('aria-current')).toBe('page');

      toolbar.click();
      await new Promise((resolve) => setTimeout(resolve, 20));

      // [aria-current="page"] is painted like .is-active, so a stale marker
      // keeps Appearance looking selected next to the real section.
      expect(appearance.classList.contains('is-active')).toBe(false);
      expect(appearance.hasAttribute('aria-current')).toBe(false);
      expect(toolbar.getAttribute('aria-current')).toBe('page');
      expect(toolbar.classList.contains('is-active')).toBe(true);
      expect(document.getElementById('sec-appearance').classList.contains('active')).toBe(false);
      expect(document.getElementById('sec-toolbar').classList.contains('active')).toBe(true);
    } finally {
      dom.window.close();
    }
  });
});

describe('Settings page policy and data block', () => {
  const { buildSettingsPage: buildSettings } = require('../../napture/settings-ui');

  it('carries every value the page script reads in the page-data block', () => {
    const html = buildSettings({ devMode: true });
    const block = /<script type="application\/json" id="page-data">([\s\S]*?)<\/script>/.exec(html);
    expect(block).not.toBeNull();
    const data = JSON.parse(block[1]);
    const keys = new Set([...settingsScript.matchAll(/PAGE_DATA\.(\w+)/g)].map((match) => match[1]));

    expect(keys.size).toBeGreaterThan(0);
    for (const key of keys) {
      expect(Object.prototype.hasOwnProperty.call(data, key)).toBe(true);
    }
    expect(data.devMode).toBe(true);
  });

  it('loads its scripts by src and sends no unsafe-inline for scripts', () => {
    const html = buildSettings({ devMode: false });
    const tags = html.match(/<script[^>]*>/gi) || [];

    expect(tags.length).toBeGreaterThan(0);
    for (const tag of tags) {
      if (tag.includes('application/json')) continue;
      expect(tag).toContain('src=');
    }
    const csp = /<meta http-equiv="Content-Security-Policy" content="([^"]*)">/.exec(html)[1];
    const scriptSrc = csp.split(';').find((part) => part.trim().startsWith('script-src')) || '';
    expect(scriptSrc).not.toContain('unsafe-inline');
    expect(csp).toContain("connect-src 'self'");
    expect(csp).not.toContain('connect-src *');
    expect(JSON.parse(/<script type="application\/json" id="page-data">([\s\S]*?)<\/script>/.exec(html)[1]).devMode).toBe(false);
  });
});
