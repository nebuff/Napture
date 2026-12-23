// Main-process wiring for the development console.
//
// Every command mutates real browser state, but only in development: main.js
// starts this module behind `!app.isPackaged`. The fake update is exposed to the
// updater through the shared devState object, so checking for updates in
// Settings behaves exactly like a real check until the override is cleared.

const permissionPrompts = require('../permission-prompts');
const {
  POPUP_PRESETS,
  createDevConsole,
  normalizeDevVersion,
  startDevConsole
} = require('../dev-console');

const DEV_MEDIA_TAB_ID = 'dev-console-media';
const LOCAL_SYNC_SERVER_URL = 'http://127.0.0.1:8790/api';

// A real-looking artwork keeps the paused widget visible: the renderer only
// treats media as active while it is playing or has artwork/video.
const DEV_MEDIA_ARTWORK = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="120">'
  + '<rect width="120" height="120" rx="14" fill="#7f8cff"/>'
  + '<text x="60" y="76" font-size="52" text-anchor="middle" fill="#ffffff">&#9835;</text>'
  + '</svg>'
);

const CHROME_LAYOUT_CSS = [
  '#header-bar { outline: 2px solid #ff6b6b !important; outline-offset: -2px !important; }',
  '#main-container { outline: 2px solid #4ecdc4 !important; outline-offset: -2px !important; }',
  '#sidebar { outline: 2px solid #ffd93d !important; outline-offset: -2px !important; }',
  '#viewport-placeholder { outline: 2px dashed #7f8cff !important; outline-offset: -2px !important; }',
  '#activity-cards-container { outline: 2px dotted #ff9f43 !important; outline-offset: 2px !important; }'
].join('\n');

const PAGE_LAYOUT_CSS = [
  'html { outline: 2px dashed #7f8cff !important; outline-offset: -2px !important; }',
  'body::after {',
  "  content: 'page viewport (dev layout bounds)';",
  '  position: fixed;',
  '  top: 10px;',
  '  left: 10px;',
  '  z-index: 2147483647;',
  '  padding: 4px 8px;',
  '  border-radius: 6px;',
  '  background: rgba(127, 140, 255, 0.94);',
  '  color: #ffffff;',
  '  font: 12px/1.3 system-ui, sans-serif;',
  '  pointer-events: none;',
  '}'
].join('\n');

const LAYOUT_LEGEND = [
  '  red     #header-bar',
  '  teal    #main-container (workspace)',
  '  yellow  #sidebar',
  '  purple  #viewport-placeholder / page viewport (dashed)',
  '  orange  #activity-cards-container (sidebar widgets)'
];

function createDevConsoleHandlers(deps) {
  const {
    app,
    browserWindows,
    getMainWindow,
    getFocusedWindow,
    getActiveView,
    getWindowState,
    broadcastMediaState,
    tabViews,
    devState,
    requestSitePermissionDecision,
    cancelActivePermissionPrompt,
    simulateUpdateInstall,
    clearDevUpdate,
    getWhatsNewPreviewInfo,
    openWhatsNewWindow,
    closeWhatsNewWindow,
    openOnboardingWindow,
    closeOnboardingWindow,
    openTutorial,
    getSetting,
    setSetting,
    syncEngine,
    write = (text) => process.stdout.write(text)
  } = deps;

  if (!devState.widgets) devState.widgets = new Set();

  // Inserted CSS is tracked per webContents so disabling removes exactly what
  // was added. A reloaded page loses the CSS; turning bounds off and on again
  // re-applies it.
  const layoutCssEntries = new Map();

  function sendDevEvent(payload) {
    for (const win of browserWindows) {
      if (!win || win.isDestroyed()) continue;
      try {
        const contents = win.webContents;
        if (contents && !contents.isDestroyed()) contents.send('dev-console-event', payload);
      } catch (e) {}
    }
  }

  function browserWindow() {
    const focused = typeof getFocusedWindow === 'function' ? getFocusedWindow() : null;
    if (focused && browserWindows.has(focused) && !focused.isDestroyed()) return focused;
    const main = typeof getMainWindow === 'function' ? getMainWindow() : null;
    if (main && !main.isDestroyed()) return main;
    for (const win of browserWindows) {
      if (win && !win.isDestroyed()) return win;
    }
    return null;
  }

  async function ensureLayoutCss(contents, css) {
    if (!contents || contents.isDestroyed() || layoutCssEntries.has(contents)) return;
    try {
      const key = await contents.insertCSS(css, { cssOrigin: 'user' });
      layoutCssEntries.set(contents, key);
    } catch (e) {}
  }

  async function setLayoutBounds(enabled) {
    devState.layoutBounds = !!enabled;
    if (!enabled) {
      for (const [contents, key] of layoutCssEntries) {
        try {
          if (!contents.isDestroyed()) await contents.removeInsertedCSS(key);
        } catch (e) {}
      }
      layoutCssEntries.clear();
      return devState.layoutBounds;
    }

    for (const win of browserWindows) {
      if (!win || win.isDestroyed() || !win.webContents || win.webContents.isDestroyed()) continue;
      await ensureLayoutCss(win.webContents, CHROME_LAYOUT_CSS);
    }
    for (const view of tabViews.values()) {
      if (!view || !view.webContents || view.webContents.isDestroyed()) continue;
      await ensureLayoutCss(view.webContents, PAGE_LAYOUT_CSS);
    }
    return devState.layoutBounds;
  }

  function forceMedia(state) {
    if (state === 'stop') {
      broadcastMediaState({ tabId: DEV_MEDIA_TAB_ID, state: 'stopped', mediaInfo: null });
      devState.widgets.delete('multiMedia');
      return;
    }
    const playing = state === 'playing';
    const mediaInfo = {
      tabId: DEV_MEDIA_TAB_ID,
      title: 'Dev Console Test Track',
      artist: 'Napture Dev',
      playing,
      hasVideo: false,
      artwork: DEV_MEDIA_ARTWORK,
      volume: 0.7,
      muted: false
    };
    broadcastMediaState({ tabId: DEV_MEDIA_TAB_ID, state: playing ? 'playing' : 'paused', mediaInfo });
    devState.widgets.add('multiMedia');
  }

  async function openDevPermissionPrompt(name) {
    const preset = POPUP_PRESETS[name];
    if (!preset) return ['Unknown popup "' + name + '". Available: ' + Object.keys(POPUP_PRESETS).join(', ') + '.'];

    const win = browserWindow();
    if (!win) return ['No browser window is open yet. Open a window and retry.'];
    const state = getWindowState(win);
    if (!state) return ['This window cannot show a permission prompt yet.'];

    const activeView = typeof getActiveView === 'function' ? getActiveView(win) : null;
    const contents = activeView && activeView.webContents && !activeView.webContents.isDestroyed()
      ? activeView.webContents
      : win.webContents;
    if (!contents || contents.isDestroyed()) return ['The window has no live page to anchor the prompt to.'];

    const config = permissionPrompts.PERMISSION_KINDS[preset.kind];
    if (!config) return ['Permission kind "' + preset.kind + '" is not supported.'];
    const prompt = {
      kind: preset.kind,
      names: preset.names || config.names,
      choices: config.choices
    };

    // A dedicated origin keeps the prompt out of any real site's settings row;
    // the dev flag makes overlays skip recording the answer entirely.
    requestSitePermissionDecision(win, contents, 'https://dev-console.napture.test', 'none', prompt, { dev: true })
      .then((granted) => {
        write('[dev] ' + name + ' prompt answered: ' + (granted ? 'allowed' : 'blocked/dismissed'));
      })
      .catch(() => {});

    return [
      'Opened the ' + name + ' prompt.',
      'Answer it in the window; the result is printed here.'
    ];
  }

  const handlers = {
    'update:start': ({ value }) => {
      const version = normalizeDevVersion(value);
      if (!version) {
        return ['Usage: update:start:<version>   e.g. update:start:0.24.6'];
      }
      devState.fakeUpdateVersion = version;
      devState.widgets.add('update');
      sendDevEvent({ type: 'check-updates' });
      return [
        'Fake update ' + version + ' armed (running ' + app.getVersion() + ').',
        'Every window was asked to check: the update card and Settings > About will both see it.',
        'Use the card/Settings install button, or type update:install, to run the simulated installer.'
      ];
    },

    'update:check': () => {
      sendDevEvent({ type: 'check-updates' });
      return [
        devState.fakeUpdateVersion
          ? 'Asked every window to check; the fake update ' + devState.fakeUpdateVersion + ' will be reported.'
          : 'Asked every window to check against GitHub (no fake update armed).'
      ];
    },

    'update:install': async () => {
      if (typeof simulateUpdateInstall !== 'function') return ['The updater is not available.'];
      await simulateUpdateInstall();
      return ['Simulated install finished. Nothing on disk changed.'];
    },

    'update:clear': () => {
      if (!devState.fakeUpdateVersion) return ['No fake update is armed.'];
      devState.fakeUpdateVersion = null;
      devState.widgets.delete('update');
      if (typeof clearDevUpdate === 'function') clearDevUpdate();
      return ['Fake update cleared. The next check contacts GitHub for real.'];
    },

    'popup:open': ({ value }) => openDevPermissionPrompt(value),
    'popup:close': () => {
      const win = browserWindow();
      if (!win) return ['No browser window is open.'];
      const state = getWindowState(win);
      if (!state || !state.activePermissionPrompt) return ['No permission prompt is open.'];
      cancelActivePermissionPrompt(win, state);
      return ['Closed the permission prompt.'];
    },

    'layoutBounds:set': async ({ value }) => {
      let enabled;
      if (value === 'toggle') enabled = !devState.layoutBounds;
      else if (value === 'true' || value === 'on') enabled = true;
      else if (value === 'false' || value === 'off') enabled = false;
      else {
        return ['Usage: layoutBounds:true|false|toggle', '', 'Legend:', ...LAYOUT_LEGEND];
      }
      await setLayoutBounds(enabled);
      return enabled
        ? ['Layout bounds on.', '', 'Legend:', ...LAYOUT_LEGEND]
        : ['Layout bounds off.'];
    },

    'widget:multiMedia': ({ action, value }) => {
      const wants = value !== 'false';
      if (action === 'playing') {
        forceMedia(wants ? 'playing' : 'paused');
        return ['Media widget forced to ' + (wants ? 'playing' : 'paused') + '.'];
      }
      if (action === 'pause' || action === 'paused') {
        forceMedia(wants ? 'paused' : 'playing');
        return ['Media widget forced to ' + (wants ? 'paused' : 'playing') + '.'];
      }
      if (action === 'stop' || action === 'hide') {
        forceMedia('stop');
        return ['Media widget hidden.'];
      }
      return ['Usage: widget:multiMedia:playing:true | widget:multiMedia:pause:true | widget:multiMedia:stop:true'];
    },

    'widget:update': ({ action, value }) => {
      if (action !== 'show') return ['Usage: widget:update:show:true|false'];
      const visible = value !== 'false';
      if (visible) devState.widgets.add('update');
      else devState.widgets.delete('update');
      sendDevEvent({ type: 'widget', widget: 'update', visible });
      return ['Update card ' + (visible ? 'shown' : 'hidden') + '.'];
    },

    'whatsNew:set': ({ value }) => {
      let enabled;
      if (value === 'toggle') enabled = !devState.whatsNew;
      else if (value === 'true' || value === 'on') enabled = true;
      else if (value === 'false' || value === 'off') enabled = false;
      else return ['Usage: whatsNew:true|false|toggle'];

      devState.whatsNew = enabled;
      if (!enabled) {
        const closed = typeof closeWhatsNewWindow === 'function' ? closeWhatsNewWindow() : false;
        return [closed ? 'What\'s New preview closed.' : 'No What\'s New preview was open.'];
      }

      const info = typeof getWhatsNewPreviewInfo === 'function' ? getWhatsNewPreviewInfo() : null;
      if (!info) return ['What\'s New preview is not available.'];
      if (!info.available) {
        return [
          'No local What\'s New content for ' + info.version + '.',
          'Add ' + info.markdownPath + ' and run whatsNew:true again.'
        ];
      }
      const opened = typeof openWhatsNewWindow === 'function'
        ? openWhatsNewWindow({ preview: true })
        : false;
      if (!opened) return ['Could not open the What\'s New page.'];
      return [
        'Showing local What\'s New for ' + info.version + '.',
        info.markdownPath
      ];
    },

    'onboarding:set': ({ action }) => {
      if (action === 'open' || action === 'reset') {
        if (typeof openOnboardingWindow !== 'function') return ['The setup window is unavailable.'];
        if (action === 'reset' && typeof setSetting === 'function') setSetting('onboardingComplete', false);
        const opened = openOnboardingWindow();
        if (!opened) return ['Could not open the setup window.'];
        if (action === 'reset') {
          return [
            'Opening setup in its own window and marked this profile as not onboarded.',
            'The browser window closes while setup runs and reopens when it finishes.',
            'Use onboarding:complete to mark it done again.'
          ];
        }
        return [
          'Opening setup in its own window. The saved completion flag was not changed.',
          'Use onboarding:reset to simulate a brand-new profile.'
        ];
      }
      if (action === 'close') {
        if (typeof closeOnboardingWindow !== 'function') return ['The setup window is unavailable.'];
        const closed = closeOnboardingWindow();
        return [closed ? 'Setup window closed.' : 'No setup window was open.'];
      }
      if (action === 'complete') {
        if (typeof setSetting !== 'function') return ['Could not change the onboarding flag.'];
        setSetting('onboardingComplete', true);
        if (typeof closeOnboardingWindow === 'function') closeOnboardingWindow();
        return ['Onboarding marked complete. The wizard will not open on the next launch.'];
      }
      return ['Usage: onboarding:open | onboarding:reset | onboarding:close | onboarding:complete'];
    },

    'tutorial:open': () => {
      if (typeof openTutorial !== 'function') return ['The tutorial is not available.'];
      const opened = openTutorial();
      return opened
        ? ['Tutorial opened. Step through it or close it when you are done.']
        : ['No browser window is open. Open one and retry.'];
    },

    'sync:local': () => {
      if (!syncEngine || typeof syncEngine.setServerUrlOverride !== 'function') {
        return ['Sync is not available.'];
      }
      if (!syncEngine.setServerUrlOverride(LOCAL_SYNC_SERVER_URL)) {
        return ['Could not set the local sync server.'];
      }
      return [
        'Sync server set to ' + LOCAL_SYNC_SERVER_URL + ' for this run only.',
        'Start it with npm run sync-server. Nothing is saved; closing Napture clears the override.'
      ];
    },

    'sync:server': ({ value }) => {
      if (!syncEngine || typeof syncEngine.setServerUrlOverride !== 'function') {
        return ['Sync is not available.'];
      }
      if (!String(value || '').trim()) {
        return ['Usage: sync:server:<url>   e.g. sync:server:http://127.0.0.1:8790/api'];
      }
      if (!syncEngine.setServerUrlOverride(value)) {
        return ['Usage: sync:server:<url> with an http:// or https:// address.'];
      }
      return [
        'Sync server set to ' + syncEngine.getServerUrl() + ' for this run only.',
        'Nothing is saved; closing Napture clears the override.'
      ];
    },

    'sync:default': () => {
      if (!syncEngine || typeof syncEngine.setServerUrlOverride !== 'function') {
        return ['Sync is not available.'];
      }
      syncEngine.setServerUrlOverride('');
      const url = typeof syncEngine.getServerUrl === 'function' ? syncEngine.getServerUrl() : '';
      return ['Sync server back to ' + (url || 'default') + '. The temporary override is off.'];
    },

    'sync:status': () => {
      if (!syncEngine || typeof syncEngine.getServerUrl !== 'function') {
        return ['Sync is not available.'];
      }
      const override = typeof syncEngine.getServerUrlOverride === 'function' ? syncEngine.getServerUrlOverride() : null;
      return ['Sync server: ' + syncEngine.getServerUrl() + (override ? ' (dev override, this run only)' : '')];
    },

    'widget:defaultBrowser': ({ action, value }) => {
      if (action !== 'show') return ['Usage: widget:defaultBrowser:show:true|false'];
      const visible = value !== 'false';
      if (visible) devState.widgets.add('defaultBrowser');
      else devState.widgets.delete('defaultBrowser');
      sendDevEvent({ type: 'widget', widget: 'defaultBrowser', visible });
      return ['Default-browser card ' + (visible ? 'shown' : 'hidden') + '.'];
    },

    status: () => [
      'Napture ' + app.getVersion() + ' — dev console',
      '  fake update:    ' + (devState.fakeUpdateVersion || 'none'),
      '  layout bounds:  ' + (devState.layoutBounds ? 'on' : 'off'),
      '  what\'s new:     ' + (devState.whatsNew ? 'previewing' : 'off'),
      '  onboarding:     ' + (typeof getSetting === 'function' && getSetting('onboardingComplete', true) === false ? 'pending (opens on next launch)' : 'complete'),
      '  sync server:    ' + (syncEngine && typeof syncEngine.getServerUrl === 'function'
        ? syncEngine.getServerUrl() + (typeof syncEngine.getServerUrlOverride === 'function' && syncEngine.getServerUrlOverride() ? ' (dev override)' : '')
        : 'unavailable'),
      '  forced widgets: ' + (devState.widgets.size ? Array.from(devState.widgets).join(', ') : 'none'),
      '  windows:        ' + browserWindows.size
    ],

    clear: async () => {
      devState.fakeUpdateVersion = null;
      if (typeof clearDevUpdate === 'function') clearDevUpdate();
      devState.whatsNew = false;
      if (typeof closeWhatsNewWindow === 'function') closeWhatsNewWindow();
      if (syncEngine && typeof syncEngine.setServerUrlOverride === 'function') syncEngine.setServerUrlOverride('');
      devState.widgets.clear();
      broadcastMediaState({ tabId: DEV_MEDIA_TAB_ID, state: 'stopped', mediaInfo: null });
      await setLayoutBounds(false);
      sendDevEvent({ type: 'widget', widget: 'update', visible: false });
      sendDevEvent({ type: 'widget', widget: 'defaultBrowser', visible: false });
      return ['All dev overrides cleared.'];
    }
  };

  return {
    handlers,
    devState,
    sendDevEvent,
    setLayoutBounds
  };
}

// Starts the terminal console and returns its API. The console is a no-op when
// stdin is not an interactive terminal (CI, piped launches).
function startDevConsoleMain(deps) {
  const api = createDevConsoleHandlers(deps);
  const consoleApi = startDevConsole({ handlers: api.handlers });
  return Object.assign({}, api, { console: consoleApi });
}

module.exports = startDevConsoleMain;
module.exports.createDevConsoleHandlers = createDevConsoleHandlers;
module.exports.DEV_MEDIA_TAB_ID = DEV_MEDIA_TAB_ID;
module.exports.LOCAL_SYNC_SERVER_URL = LOCAL_SYNC_SERVER_URL;
module.exports.CHROME_LAYOUT_CSS = CHROME_LAYOUT_CSS;
module.exports.PAGE_LAYOUT_CSS = PAGE_LAYOUT_CSS;
