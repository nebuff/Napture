// Development console: the terminal commands available from `npm start`.
// The parser/help and the main-process handlers are both exercised here without
// Electron, so a command that silently stops matching a window is caught.

const {
  GROUPS,
  POPUP_PRESETS,
  buildDevUpdateResult,
  createDevConsole,
  formatHelp,
  normalizeDevVersion,
  parseDevConsoleLine
} = require('../../napture/dev-console');
const {
  createDevConsoleHandlers,
  DEV_MEDIA_TAB_ID
} = require('../../napture/main/dev-console');

function captureConsole(handlers) {
  const chunks = [];
  const api = createDevConsole({ handlers, write: (text) => chunks.push(text) });
  return { api, chunks, text: () => chunks.join('') };
}

describe('dev console parsing and help', () => {
  test('? prints the overview with every group', () => {
    const parsed = parseDevConsoleLine('?');
    expect(parsed).toEqual({ kind: 'help' });

    const help = formatHelp().join('\n');
    for (const group of GROUPS) {
      expect(help).toContain(group.name);
      expect(help).toContain(group.summary);
    }
    expect(help).toContain('update:start:0.24.6');
    expect(help).toContain('popup:open:microphoneAsk');
    expect(help).toContain('widget:multiMedia:playing:true');
    expect(help).toContain('whatsNew:true');
    expect(help).toContain('onboarding:reset');
    expect(help).toContain('tutorial:open');
  });

  test('? <group> and <group>:? both show group help', () => {
    expect(parseDevConsoleLine('? widget')).toEqual({ kind: 'group-help', group: 'widget' });
    expect(parseDevConsoleLine('update:?')).toEqual({ kind: 'group-help', group: 'update' });
    expect(parseDevConsoleLine('layoutBounds:?')).toEqual({ kind: 'group-help', group: 'layoutBounds' });
    expect(parseDevConsoleLine('popup:?')).toEqual({ kind: 'group-help', group: 'popup' });
    expect(parseDevConsoleLine('whatsNew:?')).toEqual({ kind: 'group-help', group: 'whatsNew' });
    expect(parseDevConsoleLine('onboarding:?')).toEqual({ kind: 'group-help', group: 'onboarding' });
  });

  test('onboarding accepts open, reset, close and complete', () => {
    expect(parseDevConsoleLine('onboarding:open')).toEqual({
      kind: 'command',
      key: 'onboarding:set',
      args: { action: 'open', value: 'open' }
    });
    expect(parseDevConsoleLine('onboarding:close')).toEqual({
      kind: 'command',
      key: 'onboarding:set',
      args: { action: 'close', value: 'close' }
    });
    expect(parseDevConsoleLine('onboarding:reset')).toEqual({
      kind: 'command',
      key: 'onboarding:set',
      args: { action: 'reset', value: 'reset' }
    });
    expect(parseDevConsoleLine('onboarding:complete')).toEqual({
      kind: 'command',
      key: 'onboarding:set',
      args: { action: 'complete', value: 'complete' }
    });
  });

  test('tutorial opens the tour from the dev console', () => {
    expect(parseDevConsoleLine('tutorial:open')).toEqual({
      kind: 'command',
      key: 'tutorial:open',
      args: { action: 'open', value: 'open' }
    });
    expect(parseDevConsoleLine('tutorial:?')).toEqual({ kind: 'group-help', group: 'tutorial' });
  });

  test('whatsNew accepts true, false and toggle', () => {
    expect(parseDevConsoleLine('whatsNew:true')).toEqual({
      kind: 'command',
      key: 'whatsNew:set',
      args: { action: 'true', value: 'true' }
    });
    expect(parseDevConsoleLine('whatsNew:false')).toEqual({
      kind: 'command',
      key: 'whatsNew:set',
      args: { action: 'false', value: 'false' }
    });
    expect(parseDevConsoleLine('whatsNew:toggle')).toEqual({
      kind: 'command',
      key: 'whatsNew:set',
      args: { action: 'toggle', value: 'toggle' }
    });
  });

  test('update commands carry the version value', () => {
    expect(parseDevConsoleLine('update:start:0.24.6')).toEqual({
      kind: 'command',
      key: 'update:start',
      args: { action: 'start', value: '0.24.6' }
    });
    expect(parseDevConsoleLine('update:check')).toEqual({
      kind: 'command',
      key: 'update:check',
      args: { action: 'check', value: '' }
    });
  });

  test('widget, popup and layout bounds commands parse into handler keys', () => {
    expect(parseDevConsoleLine('widget:multiMedia:playing:true')).toEqual({
      kind: 'command',
      key: 'widget:multiMedia',
      args: { action: 'playing', value: 'true' }
    });
    expect(parseDevConsoleLine('widget:update:show:false')).toEqual({
      kind: 'command',
      key: 'widget:update',
      args: { action: 'show', value: 'false' }
    });
    expect(parseDevConsoleLine('popup:open:microphoneAsk')).toEqual({
      kind: 'command',
      key: 'popup:open',
      args: { action: 'open', value: 'microphoneAsk' }
    });
    expect(parseDevConsoleLine('layoutBounds:true')).toEqual({
      kind: 'command',
      key: 'layoutBounds:set',
      args: { action: 'true', value: 'true' }
    });
    expect(parseDevConsoleLine('status')).toEqual({ kind: 'command', key: 'status', args: {} });
  });

  test('unknown commands and groups are reported instead of executed', () => {
    expect(parseDevConsoleLine('nonsense').kind).toBe('error');
    expect(parseDevConsoleLine('unknown:thing').kind).toBe('error');
    const unknownGroup = parseDevConsoleLine('? nope');
    expect(unknownGroup).toEqual({ kind: 'group-help', group: 'nope' });

    const { api, text } = captureConsole({});
    api.run('? nope');
    expect(text()).toContain('Unknown command group');
  });

  test('command output is printed and handler failures are reported', async () => {
    const calls = [];
    const { api, text } = captureConsole({
      status: (args) => {
        calls.push(args);
        return ['status line'];
      },
      'update:check': () => {
        throw new Error('boom');
      }
    });

    const ok = await api.run('status');
    expect(ok.ok).toBe(true);
    expect(calls).toEqual([{}]);
    expect(text()).toContain('status line');

    await api.run('update:check');
    expect(text()).toContain('Command failed: boom');

    await api.run('widget:nothing:here');
    expect(text()).toContain('Unknown command');
  });

  test('version normalization accepts releases and rejects junk', () => {
    expect(normalizeDevVersion('0.24.6')).toBe('0.24.6');
    expect(normalizeDevVersion('v1.2.3')).toBe('1.2.3');
    expect(normalizeDevVersion('0.25.0-beta.2')).toBe('0.25.0-beta.2');
    expect(normalizeDevVersion('0.24')).toBe('');
    expect(normalizeDevVersion('latest')).toBe('');
    expect(normalizeDevVersion('')).toBe('');
  });

  test('the fake update result looks like a real check result', () => {
    const result = buildDevUpdateResult({ version: '0.24.6', currentVersion: '0.24.9-beta' });
    expect(result).toMatchObject({
      updateAvailable: true,
      version: '0.24.6',
      currentVersion: '0.24.9-beta',
      manual: false,
      dev: true
    });
    expect(result.release_notes).toContain('Simulated update 0.24.6');
    expect(result.release_url).toMatch(/^https:\/\/github\.com\/nebuff\/Napture\/releases$/);
  });

  test('the prompt presets cover every documented popup name', () => {
    expect(Object.keys(POPUP_PRESETS).sort()).toEqual([
      'bluetoothAsk',
      'cameraAndMicrophoneAsk',
      'cameraAsk',
      'clipboardAsk',
      'encryptedMediaAsk',
      'locationAsk',
      'microphoneAsk',
      'nfcAsk',
      'notificationsAsk'
    ]);
  });
});

function makeHandlerDeps() {
  const writes = [];
  const sent = [];
  const insertCSS = jest.fn(async () => 'css-key');
  const removeInsertedCSS = jest.fn(async () => {});
  const webContents = {
    id: 1,
    isDestroyed: () => false,
    insertCSS,
    removeInsertedCSS,
    send: jest.fn((channel, payload) => sent.push({ channel, payload }))
  };
  const win = { isDestroyed: () => false, webContents };
  const browserWindows = new Set([win]);
  const broadcastMediaState = jest.fn();
  const simulateUpdateInstall = jest.fn(async () => ({ simulated: true }));
  const clearDevUpdate = jest.fn();
  const requestSitePermissionDecision = jest.fn(async () => true);
  const cancelActivePermissionPrompt = jest.fn();
  const devState = { fakeUpdateVersion: null, layoutBounds: false, whatsNew: false, widgets: new Set() };
  const settings = { onboardingComplete: true };
  const setSetting = jest.fn((key, value) => { settings[key] = value; });
  const getSetting = (key, fallback) => (key in settings ? settings[key] : fallback);
  const openWhatsNewWindow = jest.fn(() => true);
  const closeWhatsNewWindow = jest.fn(() => true);
  const openOnboardingWindow = jest.fn(() => true);
  const closeOnboardingWindow = jest.fn(() => true);
  const openTutorial = jest.fn(() => true);
  const getWhatsNewPreviewInfo = jest.fn(() => ({
    version: '0.24.9-beta',
    available: true,
    reason: null,
    markdownPath: '/repo/WHATSNEW/0.24.9-beta/NEW.md'
  }));

  const handlers = createDevConsoleHandlers({
    app: { getVersion: () => '0.24.9-beta' },
    browserWindows,
    getMainWindow: () => win,
    getFocusedWindow: () => win,
    getActiveView: () => null,
    getWindowState: () => ({}),
    broadcastMediaState,
    tabViews: new Map(),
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
    write: (text) => writes.push(text)
  }).handlers;

  return {
    handlers,
    devState,
    sent,
    writes,
    win,
    webContents,
    broadcastMediaState,
    simulateUpdateInstall,
    clearDevUpdate,
    requestSitePermissionDecision,
    cancelActivePermissionPrompt,
    openWhatsNewWindow,
    closeWhatsNewWindow,
    openOnboardingWindow,
    closeOnboardingWindow,
    openTutorial,
    getWhatsNewPreviewInfo,
    settings,
    setSetting,
    getSetting,
    insertCSS,
    removeInsertedCSS
  };
}

describe('dev console main-process commands', () => {
  test('update:start arms the fake update and asks windows to check', async () => {
    const deps = makeHandlerDeps();
    const lines = await deps.handlers['update:start']({ value: '0.24.6' });
    expect(deps.devState.fakeUpdateVersion).toBe('0.24.6');
    expect(lines.join(' ')).toContain('Fake update 0.24.6 armed');
    expect(deps.sent).toContainEqual({
      channel: 'dev-console-event',
      payload: { type: 'check-updates' }
    });
  });

  test('update:start rejects an invalid version', async () => {
    const deps = makeHandlerDeps();
    const lines = await deps.handlers['update:start']({ value: 'not-a-version' });
    expect(deps.devState.fakeUpdateVersion).toBeNull();
    expect(lines.join(' ')).toContain('Usage: update:start');
  });

  test('update:clear drops the fake update and the updater state', async () => {
    const deps = makeHandlerDeps();
    await deps.handlers['update:start']({ value: '0.24.6' });
    const lines = await deps.handlers['update:clear']();
    expect(deps.devState.fakeUpdateVersion).toBeNull();
    expect(deps.clearDevUpdate).toHaveBeenCalled();
    expect(lines.join(' ')).toContain('cleared');
  });

  test('update:install runs the simulated installer only', async () => {
    const deps = makeHandlerDeps();
    const lines = await deps.handlers['update:install']();
    expect(deps.simulateUpdateInstall).toHaveBeenCalledTimes(1);
    expect(lines.join(' ')).toContain('Nothing on disk changed');
  });

  test('media widget commands force playing, paused and stopped states', async () => {
    const deps = makeHandlerDeps();

    await deps.handlers['widget:multiMedia']({ action: 'playing', value: 'true' });
    let payload = deps.broadcastMediaState.mock.calls[0][0];
    expect(payload).toMatchObject({
      tabId: DEV_MEDIA_TAB_ID,
      state: 'playing',
      mediaInfo: { playing: true, tabId: DEV_MEDIA_TAB_ID }
    });
    expect(payload.mediaInfo.artwork).toContain('data:image/svg+xml');
    expect(deps.devState.widgets.has('multiMedia')).toBe(true);

    await deps.handlers['widget:multiMedia']({ action: 'pause', value: 'true' });
    payload = deps.broadcastMediaState.mock.calls[1][0];
    expect(payload.state).toBe('paused');
    expect(payload.mediaInfo.playing).toBe(false);

    await deps.handlers['widget:multiMedia']({ action: 'stop', value: 'true' });
    payload = deps.broadcastMediaState.mock.calls[2][0];
    expect(payload).toMatchObject({ tabId: DEV_MEDIA_TAB_ID, state: 'stopped', mediaInfo: null });
    expect(deps.devState.widgets.has('multiMedia')).toBe(false);
  });

  test('card widgets are shown and hidden through the renderer event', async () => {
    const deps = makeHandlerDeps();
    await deps.handlers['widget:update']({ action: 'show', value: 'true' });
    expect(deps.sent).toContainEqual({
      channel: 'dev-console-event',
      payload: { type: 'widget', widget: 'update', visible: true }
    });

    await deps.handlers['widget:defaultBrowser']({ action: 'show', value: 'false' });
    expect(deps.sent).toContainEqual({
      channel: 'dev-console-event',
      payload: { type: 'widget', widget: 'defaultBrowser', visible: false }
    });
  });

  test("whatsNew:true opens the local preview without touching release state", async () => {
    const deps = makeHandlerDeps();
    const lines = await deps.handlers['whatsNew:set']({ value: 'true' });

    expect(deps.devState.whatsNew).toBe(true);
    expect(deps.openWhatsNewWindow).toHaveBeenCalledWith({ preview: true });
    expect(lines.join(' ')).toContain('Showing local What\'s New for 0.24.9-beta');
    expect(lines.join(' ')).toContain('/repo/WHATSNEW/0.24.9-beta/NEW.md');

    const off = await deps.handlers['whatsNew:set']({ value: 'false' });
    expect(deps.devState.whatsNew).toBe(false);
    expect(deps.closeWhatsNewWindow).toHaveBeenCalled();
    expect(off.join(' ')).toContain('preview closed');
  });

  test('whatsNew:true points at the missing local NEW.md', async () => {
    const deps = makeHandlerDeps();
    deps.getWhatsNewPreviewInfo.mockReturnValue({
      version: '0.24.9-beta',
      available: false,
      reason: 'no-markdown',
      markdownPath: '/repo/WHATSNEW/0.24.9-beta/NEW.md'
    });

    const lines = await deps.handlers['whatsNew:set']({ value: 'true' });

    expect(deps.openWhatsNewWindow).not.toHaveBeenCalled();
    expect(lines.join(' ')).toContain('No local What\'s New content for 0.24.9-beta');
    expect(lines.join(' ')).toContain('/repo/WHATSNEW/0.24.9-beta/NEW.md');
  });

  test('whatsNew:toggle flips the preview state', async () => {
    const deps = makeHandlerDeps();

    await deps.handlers['whatsNew:set']({ value: 'toggle' });
    expect(deps.devState.whatsNew).toBe(true);
    expect(deps.openWhatsNewWindow).toHaveBeenCalledTimes(1);

    await deps.handlers['whatsNew:set']({ value: 'toggle' });
    expect(deps.devState.whatsNew).toBe(false);
    expect(deps.closeWhatsNewWindow).toHaveBeenCalledTimes(1);
  });

  test('layout bounds insert and then remove CSS from chrome windows', async () => {
    const deps = makeHandlerDeps();
    const on = await deps.handlers['layoutBounds:set']({ value: 'true' });
    expect(deps.devState.layoutBounds).toBe(true);
    expect(deps.insertCSS).toHaveBeenCalledTimes(1);
    expect(deps.insertCSS.mock.calls[0][1]).toEqual({ cssOrigin: 'user' });
    expect(on.join(' ')).toContain('Layout bounds on');

    const off = await deps.handlers['layoutBounds:set']({ value: 'toggle' });
    expect(deps.devState.layoutBounds).toBe(false);
    expect(deps.removeInsertedCSS).toHaveBeenCalledWith('css-key');
    expect(off.join(' ')).toContain('Layout bounds off');
  });

  test('popup:open sends a dev prompt without recording a site decision', async () => {
    const deps = makeHandlerDeps();
    const lines = await deps.handlers['popup:open']({ value: 'microphoneAsk' });
    expect(lines.join(' ')).toContain('microphoneAsk');
    expect(deps.requestSitePermissionDecision).toHaveBeenCalledTimes(1);

    const [win, contents, origin, containerId, prompt, options] =
      deps.requestSitePermissionDecision.mock.calls[0];
    expect(win).toBe(deps.win);
    expect(contents).toBe(deps.webContents);
    expect(origin).toBe('https://dev-console.napture.test');
    expect(containerId).toBe('none');
    expect(prompt).toEqual({
      kind: 'microphone',
      names: ['microphone'],
      choices: ['allow', 'once', 'block']
    });
    expect(options).toEqual({ dev: true });

    // The answer is printed asynchronously once the popup resolves.
    await Promise.resolve();
    await Promise.resolve();
    expect(deps.writes.join('')).toContain('microphoneAsk prompt answered: allowed');
  });

  test('popup:close dismisses the active prompt and unknown names are listed', async () => {
    const deps = makeHandlerDeps();
    const unknown = await deps.handlers['popup:open']({ value: 'wat' });
    expect(unknown.join(' ')).toContain('Unknown popup "wat"');

    const noPrompt = await deps.handlers['popup:close']();
    expect(noPrompt.join(' ')).toContain('No permission prompt is open');

    const active = makeHandlerDeps();
    const handlers = createDevConsoleHandlers({
      app: { getVersion: () => '0.24.9-beta' },
      browserWindows: new Set([active.win]),
      getMainWindow: () => active.win,
      getFocusedWindow: () => active.win,
      getActiveView: () => null,
      getWindowState: () => ({ activePermissionPrompt: {} }),
      broadcastMediaState: active.broadcastMediaState,
      tabViews: new Map(),
      devState: active.devState,
      requestSitePermissionDecision: active.requestSitePermissionDecision,
      cancelActivePermissionPrompt: active.cancelActivePermissionPrompt,
      simulateUpdateInstall: active.simulateUpdateInstall,
      clearDevUpdate: active.clearDevUpdate,
      write: () => {}
    }).handlers;

    const closed = await handlers['popup:close']();
    expect(active.cancelActivePermissionPrompt).toHaveBeenCalled();
    expect(closed.join(' ')).toContain('Closed the permission prompt');
  });

  test('onboarding:open opens the setup window without touching the completion flag', async () => {
    const deps = makeHandlerDeps();
    const lines = await deps.handlers['onboarding:set']({ action: 'open' });

    expect(deps.openOnboardingWindow).toHaveBeenCalledTimes(1);
    expect(deps.setSetting).not.toHaveBeenCalled();
    expect(deps.settings.onboardingComplete).toBe(true);
    expect(lines.join(' ')).toContain('Opening setup in its own window');
  });

  test('onboarding:reset marks the profile new and opens the setup window', async () => {
    const deps = makeHandlerDeps();
    const lines = await deps.handlers['onboarding:set']({ action: 'reset' });

    expect(deps.setSetting).toHaveBeenCalledWith('onboardingComplete', false);
    expect(deps.settings.onboardingComplete).toBe(false);
    expect(deps.openOnboardingWindow).toHaveBeenCalledTimes(1);
    expect(lines.join(' ')).toContain('not onboarded');
  });

  test('onboarding:open reports a setup window that could not open', async () => {
    const deps = makeHandlerDeps();
    deps.openOnboardingWindow.mockReturnValueOnce(false);

    const lines = await deps.handlers['onboarding:set']({ action: 'open' });
    expect(lines.join(' ')).toContain('Could not open the setup window');
  });

  test('onboarding:close closes the setup window', async () => {
    const deps = makeHandlerDeps();
    const lines = await deps.handlers['onboarding:set']({ action: 'close' });

    expect(deps.closeOnboardingWindow).toHaveBeenCalledTimes(1);
    expect(lines.join(' ')).toContain('Setup window closed');
  });

  test('onboarding:complete marks setup finished and closes the window', async () => {
    const deps = makeHandlerDeps();
    deps.settings.onboardingComplete = false;

    const lines = await deps.handlers['onboarding:set']({ action: 'complete' });
    expect(deps.setSetting).toHaveBeenCalledWith('onboardingComplete', true);
    expect(deps.settings.onboardingComplete).toBe(true);
    expect(deps.closeOnboardingWindow).toHaveBeenCalled();
    expect(lines.join(' ')).toContain('marked complete');
  });

  test('onboarding:open does not need a browser window', async () => {
    const deps = makeHandlerDeps();
    const handlers = createDevConsoleHandlers({
      app: { getVersion: () => '0.24.9-beta' },
      browserWindows: new Set(),
      getMainWindow: () => null,
      getFocusedWindow: () => null,
      getWindowState: () => null,
      broadcastMediaState: deps.broadcastMediaState,
      tabViews: new Map(),
      devState: deps.devState,
      getSetting: deps.getSetting,
      setSetting: deps.setSetting,
      openOnboardingWindow: deps.openOnboardingWindow,
      closeOnboardingWindow: deps.closeOnboardingWindow,
      write: () => {}
    }).handlers;

    const lines = await handlers['onboarding:set']({ action: 'open' });
    expect(deps.openOnboardingWindow).toHaveBeenCalledTimes(1);
    expect(deps.setSetting).not.toHaveBeenCalled();
    expect(lines.join(' ')).toContain('Opening setup in its own window');
  });

  test('tutorial:open starts the tour and reports when no window can show it', async () => {
    const deps = makeHandlerDeps();
    const lines = await deps.handlers['tutorial:open']();
    expect(deps.openTutorial).toHaveBeenCalledTimes(1);
    expect(lines.join(' ')).toContain('Tutorial opened');

    deps.openTutorial.mockReturnValueOnce(false);
    const missing = await deps.handlers['tutorial:open']();
    expect(missing.join(' ')).toContain('No browser window is open');
  });

  test('status reports the armed overrides and clear resets them', async () => {
    const deps = makeHandlerDeps();
    await deps.handlers['update:start']({ value: '0.24.6' });
    await deps.handlers['widget:multiMedia']({ action: 'playing', value: 'true' });

    const status = (await deps.handlers.status()).join('\n');
    expect(status).toContain('0.24.9-beta');
    expect(status).toContain('fake update:    0.24.6');
    expect(status).toContain("what's new:     off");
    expect(status).toContain('onboarding:     complete');
    expect(status).toContain('multiMedia');

    const cleared = await deps.handlers.clear();
    expect(deps.devState.fakeUpdateVersion).toBeNull();
    expect(deps.devState.widgets.size).toBe(0);
    expect(deps.devState.layoutBounds).toBe(false);
    expect(deps.devState.whatsNew).toBe(false);
    expect(deps.closeWhatsNewWindow).toHaveBeenCalled();
    expect(cleared.join(' ')).toContain('All dev overrides cleared');
  });
});
