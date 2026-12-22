// What an extension may see and change through the chrome.tabs bridge.
// The handlers used to answer with every tab's address for any caller; they now
// follow the manifest of the extension that sent the message: the "tabs"
// permission shows addresses, a host permission shows only the tabs it covers,
// and a tab is only moved when the extension may read both addresses.
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const { pathToFileURL } = require('url');

const {
  createTabAccess,
  matchesPattern,
  canSeeTabUrl,
  tabForAccess,
  checkTabNavigation
} = require('../../napture/extension-tab-access');

const EXT_ID = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const OTHER_ID = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
const SETTINGS_FILE = path.join(os.tmpdir(), 'napture-settings.html');

const TABS = [
  {
    id: 11,
    windowId: 3,
    index: 0,
    active: true,
    highlighted: true,
    selected: true,
    pinned: false,
    incognito: false,
    url: 'https://mail.example.com/inbox',
    title: 'Inbox',
    status: 'complete',
    audible: false,
    mutedInfo: { muted: false },
    discarded: false,
    autoDiscardable: true,
    groupId: -1
  },
  {
    id: 12,
    windowId: 3,
    index: 1,
    active: false,
    highlighted: false,
    selected: false,
    pinned: false,
    incognito: false,
    url: 'https://news.example.org/',
    title: 'News',
    status: 'complete',
    audible: false,
    mutedInfo: { muted: false },
    discarded: false,
    autoDiscardable: true,
    groupId: -1
  }
];

// The real resolver from the main process, so the sender rule under test is the
// one production uses.
function loadExtensionIdResolver() {
  const source = fs.readFileSync(path.resolve(__dirname, '../../napture/main.js'), 'utf8');
  const marker = 'function extensionIdFromWebContents(';
  const start = source.indexOf(marker);
  if (start === -1) throw new Error('extensionIdFromWebContents not found');
  let depth = 0;
  for (let i = source.indexOf('{', start); i < source.length; i++) {
    const ch = source[i];
    if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) {
        const code = source.slice(start, i + 1);
        return vm.runInNewContext(`${code}\nextensionIdFromWebContents`, {});
      }
    }
  }
  throw new Error('unbalanced braces while extracting extensionIdFromWebContents');
}

const extensionIdFromWebContents = loadExtensionIdResolver();

function extensionPage(id, file = 'popup.html') {
  return `chrome-extension://${id}/${file}`;
}

/**
 * Loads the extension IPC module with stub Electron pieces.
 *
 * `manifests` maps an extension id to what `getPermissions` returns for it.
 */
function loadBridge(manifests = {}) {
  const handlers = new Map();
  const listeners = new Map();
  const ipcMain = {
    handle(channel, fn) { handlers.set(channel, fn); },
    on(channel, fn) { listeners.set(channel, fn); }
  };

  const loadURL = jest.fn();
  const viewWebContents = {
    getURL: () => TABS[0].url,
    loadURL,
    reload: jest.fn(),
    isDestroyed: () => false,
    send: jest.fn()
  };
  const win = {
    id: 3,
    isDestroyed: () => false,
    isMinimized: () => false,
    show: jest.fn(),
    focus: jest.fn(),
    restore: jest.fn(),
    webContents: { send: jest.fn() }
  };

  const deps = {
    ipcMain,
    BrowserWindow: {
      fromWebContents: jest.fn(() => win),
      fromId: jest.fn(() => win),
      getFocusedWindow: jest.fn(() => null)
    },
    settingsFile: SETTINGS_FILE,
    browserWindows: [],
    getWindowFromWebContents: jest.fn(() => win),
    getWindowState: jest.fn(() => ({ tabs: new Set([11, 12]), activeTabId: 11 })),
    tabViews: new Map([[11, { webContents: viewWebContents }]]),
    extensionHost: {
      getPermissions: jest.fn((id) => (Object.prototype.hasOwnProperty.call(manifests, id) ? manifests[id] : null)),
      list: jest.fn(() => []),
      remove: jest.fn(async () => [])
    },
    openExtensionTab: jest.fn((props) => ({
      id: 99,
      windowId: 3,
      index: 0,
      active: true,
      url: props && props.url ? props.url : 'about:blank',
      title: ''
    })),
    openExtensionPopup: jest.fn(),
    getExtensionTargetWindow: jest.fn(() => win),
    collectExtensionTabs: jest.fn(() => TABS.map((tab) => ({ ...tab }))),
    collectExtensionWindows: jest.fn((populate) => [
      populate ? { id: 3, focused: true, tabs: TABS.map((tab) => ({ ...tab })) } : { id: 3, focused: true }
    ]),
    getWindowTabsSnapshot: jest.fn(() => TABS.map((tab) => ({ ...tab }))),
    extensionIdFromWebContents,
    refreshExtensionContextMenus: jest.fn(() => Promise.resolve(null)),
    extensionTabs: new Map(),
    findRealTabLocation: jest.fn((id) => (id === 11 ? { win, view: { webContents: viewWebContents } } : null)),
    tabMatchesQuery: jest.fn(() => true),
    addExtensionToolbarButton: jest.fn(),
    removeExtensionToolbarButton: jest.fn(),
    broadcastExtensionsChanged: jest.fn(),
    destroyExtensionPopupsForExtension: jest.fn(),
    extensionContextMenus: new Map(),
    extensionMenuSyncAt: new Map(),
    fitExtensionPopupToContent: jest.fn(),
    extensionPopupSizeFor: jest.fn(() => null),
    hideExtensionPopup: jest.fn(),
    suspendedExtensionPopups: new Map(),
    getExtensionPopupView: jest.fn(() => null),
    getExtensionPopupZoomFactor: jest.fn(() => 1)
  };

  const register = require('../../napture/main/ipc/extensions');
  register(deps);

  const eventFor = (url, extra = {}) => ({
    sender: { getURL: () => url, isDestroyed: () => false, mainFrame: { url } },
    senderFrame: { url },
    ...extra
  });

  return { handlers, listeners, deps, loadURL, win, eventFor, viewWebContents };
}

describe('tab access from a manifest', () => {
  test('with no permissions no address is visible', () => {
    const access = createTabAccess({ permissions: ['storage'], hostPermissions: [] });

    expect(access.canSeeAllTabs).toBe(false);
    expect(canSeeTabUrl(access, TABS[0].url)).toBe(false);
    expect(canSeeTabUrl(access, TABS[1].url)).toBe(false);
  });

  test('the tabs permission shows every address', () => {
    const access = createTabAccess({ permissions: ['tabs'], hostPermissions: [] });

    expect(canSeeTabUrl(access, TABS[0].url)).toBe(true);
    expect(canSeeTabUrl(access, TABS[1].url)).toBe(true);
  });

  test('a host permission shows only the addresses it covers', () => {
    const access = createTabAccess({ hostPermissions: ['https://*.example.com/*'] });

    expect(canSeeTabUrl(access, 'https://mail.example.com/inbox')).toBe(true);
    expect(canSeeTabUrl(access, 'https://example.com/')).toBe(true);
    expect(canSeeTabUrl(access, 'https://news.example.org/')).toBe(false);
    expect(tabForAccess(access, TABS[1])).toMatchObject({ id: 12, url: '', title: '' });
  });

  test('a host pattern in permissions counts, and * covers only web schemes', () => {
    const access = createTabAccess({ permissions: ['*://*.example.org/*'], hostPermissions: [] });

    expect(matchesPattern('*://*.example.org/*', 'https://news.example.org/')).toBe(true);
    expect(matchesPattern('*://*.example.org/*', 'chrome-extension://abc/page.html')).toBe(false);
    expect(canSeeTabUrl(access, 'https://news.example.org/')).toBe(true);
    expect(canSeeTabUrl(access, 'https://mail.example.com/inbox')).toBe(false);
  });

  test('a move needs both addresses covered and a scheme tabs open', () => {
    const matching = createTabAccess({ hostPermissions: ['https://*.example.com/*'] });

    expect(checkTabNavigation(matching, 'https://mail.example.com/inbox', 'https://mail.example.com/sent'))
      .toEqual({ ok: true, error: null });
    expect(checkTabNavigation(matching, 'https://mail.example.com/inbox', 'https://news.example.org/').ok).toBe(false);
    expect(checkTabNavigation(matching, 'https://news.example.org/', 'https://mail.example.com/').ok).toBe(false);
    expect(checkTabNavigation(matching, 'https://mail.example.com/', 'javascript:alert(1)').ok).toBe(false);
    expect(checkTabNavigation(matching, 'https://mail.example.com/', 'file:///etc/passwd').ok).toBe(false);
    expect(checkTabNavigation(null, 'https://mail.example.com/', 'https://mail.example.com/').ok).toBe(false);
  });
});

describe('extension tab bridge permissions', () => {
  const NO_PERMISSIONS = { permissions: ['storage'], hostPermissions: [] };
  const TABS_ONLY = { permissions: ['tabs'], hostPermissions: [] };
  const MAIL_HOST = { permissions: ['storage'], hostPermissions: ['https://*.example.com/*'] };
  const OTHER_HOST = { permissions: ['storage'], hostPermissions: ['https://*.other-site.test/*'] };

  test('returns tabs without an address or title when the extension has no permissions', async () => {
    const bridge = loadBridge({ [EXT_ID]: NO_PERMISSIONS });
    const event = bridge.eventFor(extensionPage(EXT_ID));

    const tabs = await bridge.handlers.get('extensions:tabs-query')(event, {});

    expect(tabs.map((tab) => tab.id)).toEqual([11, 12]);
    expect(tabs.map((tab) => tab.url)).toEqual(['', '']);
    expect(tabs.map((tab) => tab.title)).toEqual(['', '']);
    expect(bridge.deps.extensionHost.getPermissions).toHaveBeenCalledWith(EXT_ID);
  });

  test('returns every address when the extension holds the tabs permission', async () => {
    const bridge = loadBridge({ [EXT_ID]: TABS_ONLY });
    const event = bridge.eventFor(extensionPage(EXT_ID));

    const tabs = await bridge.handlers.get('extensions:tabs-query')(event, {});

    expect(tabs.map((tab) => tab.url)).toEqual([TABS[0].url, TABS[1].url]);
    expect(tabs.map((tab) => tab.title)).toEqual(['Inbox', 'News']);
  });

  test('the tabs permission alone does not move a tab', async () => {
    const bridge = loadBridge({ [EXT_ID]: TABS_ONLY });
    const event = bridge.eventFor(extensionPage(EXT_ID));

    await expect(bridge.handlers.get('extensions:tabs-update')(
      event,
      { id: 11, props: { url: 'https://mail.example.com/sent' } }
    )).rejects.toThrow('not allowed');
    expect(bridge.loadURL).not.toHaveBeenCalled();
  });

  test('shows and moves the tab its host permission matches', async () => {
    const bridge = loadBridge({ [EXT_ID]: MAIL_HOST });
    const event = bridge.eventFor(extensionPage(EXT_ID));

    const tabs = await bridge.handlers.get('extensions:tabs-query')(event, {});
    expect(tabs.find((tab) => tab.id === 11).url).toBe('https://mail.example.com/inbox');
    expect(tabs.find((tab) => tab.id === 12)).toMatchObject({ url: '', title: '' });

    const updated = await bridge.handlers.get('extensions:tabs-update')(
      event,
      { id: 11, props: { url: 'https://mail.example.com/sent' } }
    );

    expect(bridge.loadURL).toHaveBeenCalledWith('https://mail.example.com/sent');
    expect(updated.url).toBe('https://mail.example.com/inbox');
  });

  test('hides and refuses a tab covered by a different host permission', async () => {
    const bridge = loadBridge({ [EXT_ID]: OTHER_HOST });
    const event = bridge.eventFor(extensionPage(EXT_ID));

    const tabs = await bridge.handlers.get('extensions:tabs-query')(event, {});
    expect(tabs.map((tab) => tab.url)).toEqual(['', '']);

    await expect(bridge.handlers.get('extensions:tabs-update')(
      event,
      { id: 11, props: { url: 'https://mail.example.com/sent' } }
    )).rejects.toThrow('not allowed');
    expect(bridge.loadURL).not.toHaveBeenCalled();

    await expect(bridge.handlers.get('extensions:tabs-update')(
      event,
      { id: 11, props: { url: 'https://mail.other-site.test/' } }
    )).rejects.toThrow();
    expect(bridge.loadURL).not.toHaveBeenCalled();
  });

  test('refuses a move to a scheme Napture does not open in a tab', async () => {
    const bridge = loadBridge({ [EXT_ID]: MAIL_HOST });
    const event = bridge.eventFor(extensionPage(EXT_ID));

    await expect(bridge.handlers.get('extensions:tabs-update')(
      event,
      { id: 11, props: { url: 'javascript:alert(1)' } }
    )).rejects.toThrow('does not open');
    expect(bridge.loadURL).not.toHaveBeenCalled();
  });

  test('ignores an extension id in the payload and refuses a sender that is not an extension', async () => {
    const bridge = loadBridge({ [OTHER_ID]: TABS_ONLY });
    // The sender is a web page that names an extension with permission in its
    // payload. The payload id is never used, so the answer is empty.
    const fromWebPage = bridge.eventFor('https://page.test/');
    expect(await bridge.handlers.get('extensions:tabs-query')(fromWebPage, { extensionId: OTHER_ID })).toEqual([]);
    expect(await bridge.handlers.get('extensions:tabs-get')(fromWebPage, 11)).toBeNull();
    expect(await bridge.handlers.get('extensions:tabs-update')(fromWebPage, { id: 11, props: { active: true } })).toBeNull();
    expect(bridge.deps.extensionHost.getPermissions).not.toHaveBeenCalled();
  });

  test('matches queries against redacted tabs so hidden urls and titles cannot be tested', async () => {
    const bridge = loadBridge({ [EXT_ID]: NO_PERMISSIONS });
    bridge.deps.tabMatchesQuery.mockImplementation((tab, query) => {
      if (typeof query.url === 'string' && tab.url !== query.url) return false;
      if (typeof query.title === 'string' && tab.title !== query.title) return false;
      if (typeof query.active === 'boolean' && tab.active !== query.active) return false;
      return true;
    });
    const event = bridge.eventFor(extensionPage(EXT_ID));
    const query = bridge.handlers.get('extensions:tabs-query');

    expect(await query(event, { url: TABS[0].url })).toEqual([]);
    expect(await query(event, { title: 'Inbox' })).toEqual([]);
    expect((await query(event, { active: true })).map((tab) => tab.url)).toEqual(['']);
  });

  test('refuses to reload a tab the extension cannot change', async () => {
    const bridge = loadBridge({ [EXT_ID]: NO_PERMISSIONS });
    const event = bridge.eventFor(extensionPage(EXT_ID));
    const reload = bridge.handlers.get('extensions:tabs-reload');

    expect(await reload(event, 11)).toBe(false);
    expect(bridge.viewWebContents.reload).not.toHaveBeenCalled();

    const tabsOnly = loadBridge({ [EXT_ID]: TABS_ONLY });
    expect(await tabsOnly.handlers.get('extensions:tabs-reload')(tabsOnly.eventFor(extensionPage(EXT_ID)), 11)).toBe(false);
    expect(tabsOnly.viewWebContents.reload).not.toHaveBeenCalled();

    const allowed = loadBridge({ [EXT_ID]: MAIL_HOST });
    expect(await allowed.handlers.get('extensions:tabs-reload')(allowed.eventFor(extensionPage(EXT_ID)), 11)).toBe(true);
    expect(allowed.viewWebContents.reload).toHaveBeenCalled();
  });

  test('refuses to focus a window the extension has no access to', async () => {
    const bridge = loadBridge({ [EXT_ID]: NO_PERMISSIONS });
    const event = bridge.eventFor(extensionPage(EXT_ID));
    const update = bridge.handlers.get('extensions:window-update');

    expect(await update(event, { id: 3, props: { focused: true } })).toBeNull();
    expect(bridge.win.focus).not.toHaveBeenCalled();

    const allowed = loadBridge({ [EXT_ID]: MAIL_HOST });
    expect(await allowed.handlers.get('extensions:window-update')(allowed.eventFor(extensionPage(EXT_ID)), { id: 3, props: { focused: true } }))
      .toEqual({ id: 3, focused: true });
    expect(allowed.win.focus).toHaveBeenCalled();
  });

  test('blanks addresses in windows and in the tab snapshot too', async () => {
    const bridge = loadBridge({ [EXT_ID]: NO_PERMISSIONS });
    const event = bridge.eventFor(extensionPage(EXT_ID));

    const windows = await bridge.handlers.get('extensions:windows-get-all')(event, { populate: true });
    expect(windows[0].tabs.map((tab) => tab.url)).toEqual(['', '']);

    const snapshotEvent = { ...event, returnValue: null };
    bridge.listeners.get('extensions:tabs-snapshot')(snapshotEvent);
    expect(snapshotEvent.returnValue.tabs.map((tab) => tab.url)).toEqual(['', '']);
  });

  test('keeps the current tab address for an extension that may read it', async () => {
    const bridge = loadBridge({ [EXT_ID]: TABS_ONLY });
    const event = bridge.eventFor(extensionPage(EXT_ID, 'popup.html'));
    const current = { ...event, sender: { ...event.sender, getURL: () => extensionPage(EXT_ID, 'popup.html') } };
    bridge.deps.tabViews.get(11).webContents = current.sender;

    const tab = await bridge.handlers.get('extensions:tabs-get-current')(current);
    expect(tab).toMatchObject({ id: 11, url: TABS[0].url, title: 'Inbox' });
  });

  test('answers unknown extension ids with nothing', async () => {
    const bridge = loadBridge({});
    const event = bridge.eventFor(extensionPage(EXT_ID));

    expect(await bridge.handlers.get('extensions:tabs-query')(event, {})).toEqual([]);
    expect(await bridge.handlers.get('extensions:tabs-get')(event, 11)).toBeNull();
    expect(await bridge.handlers.get('extensions:tabs-create')(event, { url: 'https://example.com/' })).toBeNull();
  });
});

describe('extension removal IPC', () => {
  const settingsUrl = pathToFileURL(SETTINGS_FILE).href;

  test('removes an installed extension for the settings window', async () => {
    const bridge = loadBridge({});
    const event = bridge.eventFor(settingsUrl);

    expect(await bridge.handlers.get('extensions:remove')(event, EXT_ID)).toEqual([]);
    expect(bridge.deps.extensionHost.remove).toHaveBeenCalledWith(EXT_ID);
    expect(bridge.deps.removeExtensionToolbarButton).toHaveBeenCalledWith(EXT_ID);
    expect(bridge.deps.broadcastExtensionsChanged).toHaveBeenCalled();
  });

  test('removes an installed extension for the internal settings page', async () => {
    const bridge = loadBridge({});
    const event = bridge.eventFor('napture://settings/#extensions');

    expect(await bridge.handlers.get('extensions:remove')(event, EXT_ID)).toEqual([]);
    expect(bridge.deps.extensionHost.remove).toHaveBeenCalledWith(EXT_ID);
  });

  test('refuses senders that are not trusted settings windows', async () => {
    const bridge = loadBridge({});
    const handler = bridge.handlers.get('extensions:remove');
    const events = [
      bridge.eventFor('https://example.com/'),
      bridge.eventFor('file:///tmp/other.html'),
      bridge.eventFor('chrome-extension://' + EXT_ID + '/popup.html'),
      bridge.eventFor('napture://settings/', {
        senderFrame: { url: 'napture://settings/', parent: { url: 'napture://settings/' } }
      }),
      bridge.eventFor(settingsUrl, { senderFrame: null }),
      bridge.eventFor(settingsUrl, { sender: null })
    ];

    for (const event of events) {
      await expect(handler(event, EXT_ID)).rejects.toThrow('Not allowed');
    }
    expect(bridge.deps.extensionHost.remove).not.toHaveBeenCalled();
  });

  test('refuses a trusted page that has no trusted window', async () => {
    const bridge = loadBridge({});
    bridge.deps.getWindowFromWebContents.mockReturnValue(null);
    bridge.deps.BrowserWindow.fromWebContents.mockReturnValue(null);
    const event = bridge.eventFor('napture://settings/');

    await expect(bridge.handlers.get('extensions:remove')(event, EXT_ID)).rejects.toThrow('Not allowed');
    expect(bridge.deps.extensionHost.remove).not.toHaveBeenCalled();
  });

  test('refuses IDs that are not plain store IDs before removal', async () => {
    const bridge = loadBridge({});
    const handler = bridge.handlers.get('extensions:remove');
    const event = bridge.eventFor(settingsUrl);

    for (const id of ['../outside', '..', '/tmp/outside', '', EXT_ID.toUpperCase(), 'z'.repeat(32), EXT_ID + '/../x']) {
      await expect(handler(event, id)).rejects.toThrow('Invalid extension ID');
    }
    expect(bridge.deps.extensionHost.remove).not.toHaveBeenCalled();
  });
});
