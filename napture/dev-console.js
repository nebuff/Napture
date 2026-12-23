// Development console for `npm start`.
//
// A developer types commands into the terminal that launched Napture and the
// main process forces the matching browser state: a fake update, a permission
// prompt, layout outlines or a sidebar widget state. Parsing and help live here
// so they can be tested without Electron; napture/main/dev-console.js wires the
// commands to the real windows and the updater.
//
// Nothing in this module is loaded when the app is packaged.

// Commands are grouped by the area they poke at. The help output is generated
// from this list, so a new command only needs an entry here and a handler.
const GROUPS = [
  {
    name: 'update',
    summary: 'Simulate update checks, the update card and the installer.',
    commands: [
      ['update:start:<version>', 'Pretend <version> is available and check now.'],
      ['update:check', 'Ask every window to check for updates (fake or real).'],
      ['update:install', 'Run the simulated installer (nothing is changed).'],
      ['update:clear', 'Forget the fake update.'],
      ['update:?', 'List these commands.']
    ]
  },
  {
    name: 'popup',
    summary: 'Open the site permission prompt card.',
    commands: [
      ['popup:open:<name>', 'Open a prompt: microphoneAsk, cameraAsk, cameraAndMicrophoneAsk, notificationsAsk, locationAsk, clipboardAsk, bluetoothAsk, encryptedMediaAsk, nfcAsk.'],
      ['popup:close', 'Dismiss the prompt that is open.'],
      ['popup:?', 'List the prompt names.']
    ]
  },
  {
    name: 'layoutBounds',
    summary: 'Outline the chrome and page layout regions.',
    commands: [
      ['layoutBounds:true', 'Show the layout outlines and their legend.'],
      ['layoutBounds:false', 'Hide the layout outlines.'],
      ['layoutBounds:toggle', 'Flip the outlines on or off.'],
      ['layoutBounds:?', 'Show the colour legend.']
    ]
  },
  {
    name: 'widget',
    summary: 'Force a sidebar widget into a state.',
    commands: [
      ['widget:multiMedia:playing:true', 'Show the media widget as playing.'],
      ['widget:multiMedia:pause:true', 'Show the media widget as paused.'],
      ['widget:multiMedia:stop:true', 'Hide the media widget.'],
      ['widget:update:show:true|false', 'Show or hide the update card.'],
      ['widget:defaultBrowser:show:true|false', 'Show or hide the default-browser card.'],
      ['widget:?', 'List these commands.']
    ]
  },
  {
    name: 'whatsNew',
    summary: "Preview the local What's New page for the running version.",
    commands: [
      ['whatsNew:true', "Open WHATSNEW/<version>/NEW.md without marking it seen."],
      ['whatsNew:false', 'Close the What\'s New preview.'],
      ['whatsNew:toggle', 'Open or close the preview.'],
      ['whatsNew:?', 'List these commands.']
    ]
  },
  {
    name: 'onboarding',
    summary: 'Show the first-run setup window for this profile.',
    commands: [
      ['onboarding:open', 'Open setup in its own window. The saved completion flag is left alone.'],
      ['onboarding:reset', 'Pretend this profile is brand new (flag = false), then open the setup window.'],
      ['onboarding:close', 'Close the setup window if it is open.'],
      ['onboarding:complete', 'Mark setup as finished, as if the wizard had been completed.'],
      ['onboarding:?', 'List these commands.']
    ]
  },
  {
    name: 'tutorial',
    summary: 'Show the first-run tour over the browser window.',
    commands: [
      ['tutorial:open', 'Start the tour from the first step without changing what was seen.'],
      ['tutorial:?', 'List these commands.']
    ]
  },
  {
    name: 'sync',
    summary: 'Point Napture Sync at a test server for this run only.',
    commands: [
      ['sync:local', 'Use the local sync server (http://127.0.0.1:8790/api).'],
      ['sync:server:<url>', 'Use another sync server URL for this run.'],
      ['sync:default', 'Return to the saved or default sync server.'],
      ['sync:status', 'Show the active sync server URL.'],
      ['sync:?', 'List these commands.']
    ]
  },
  {
    name: 'status',
    summary: 'Inspect or reset the active dev overrides.',
    commands: [
      ['status', 'Show the fake update, layout bounds and forced widgets.'],
      ['clear', 'Turn every dev override off.'],
      ['?', 'Show the command overview.'],
      ['? <group>', 'Show one group in detail.']
    ]
  }
];

// Prompt presets `popup:open:<name>` accepts. The names mirror the less
// obvious part of the flow: "Ask" is the state a site has before it is decided.
const POPUP_PRESETS = {
  microphoneAsk: { kind: 'microphone', names: ['microphone'] },
  cameraAsk: { kind: 'camera', names: ['camera'] },
  cameraAndMicrophoneAsk: { kind: 'camera', names: ['camera', 'microphone'] },
  notificationsAsk: { kind: 'notifications', names: ['notifications'] },
  locationAsk: { kind: 'geolocation', names: ['location'] },
  clipboardAsk: { kind: 'clipboard', names: ['clipboard'] },
  bluetoothAsk: { kind: 'bluetooth', names: ['bluetooth'] },
  encryptedMediaAsk: { kind: 'encrypted-media', names: ['encrypted-media'] },
  nfcAsk: { kind: 'nfc', names: ['nfc'] }
};

const POPUP_NAMES = Object.keys(POPUP_PRESETS);

// A fake update has to look like a real check result for the Settings About
// card; the dev flag keeps install-update from downloading anything.
function buildDevUpdateResult({ version, currentVersion }) {
  return {
    updateAvailable: true,
    version,
    currentVersion,
    channel: 'dev',
    manual: false,
    release_url: 'https://github.com/nebuff/Napture/releases',
    release_notes: [
      '### Simulated update ' + version,
      '',
      'This release was injected by the Napture dev console. No package was downloaded and nothing will be installed.',
      '',
      '- Update card and Settings About',
      '- Install progress and the post-update prompt',
      '- Release notes rendering'
    ].join('\n'),
    dev: true
  };
}

// Accepts "0.24.6", "v0.24.6" and prerelease/build suffixes. A bare number or
// arbitrary text is rejected so a typo never arms a nonsense version.
function normalizeDevVersion(value) {
  const raw = String(value == null ? '' : value).trim().replace(/^v/i, '');
  return /^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/.test(raw) ? raw : '';
}

function findGroup(name) {
  const wanted = String(name || '').trim().toLowerCase();
  return GROUPS.find((group) => group.name.toLowerCase() === wanted) || null;
}

function formatHelp() {
  const lines = [
    'Napture dev console (development builds only)',
    '',
    'Syntax: <group>:<action>[:<value>]',
    'Examples:',
    '  update:start:0.24.6',
    '  popup:open:microphoneAsk',
    '  layoutBounds:true',
    '  widget:multiMedia:playing:true',
    '  whatsNew:true',
    '  onboarding:reset',
    '  tutorial:open',
    '  sync:local',
    '',
    'Groups:'
  ];
  const width = Math.max(...GROUPS.map((group) => group.name.length));
  for (const group of GROUPS) lines.push('  ' + group.name.padEnd(width + 2) + group.summary);
  lines.push('');
  lines.push("Type ? <group> or <group>:? for that group's commands and values.");
  return lines;
}

function formatGroupHelp(name) {
  const group = findGroup(name);
  if (!group) return ['Unknown command group "' + String(name) + '".', ...formatHelp()];
  const width = Math.max(...group.commands.map((entry) => entry[0].length));
  const lines = [group.name + ' — ' + group.summary, ''];
  for (const entry of group.commands) lines.push('  ' + entry[0].padEnd(width + 2) + entry[1]);
  return lines;
}

// Turns one typed line into a handler key plus its arguments. The console only
// understands the documented grammar; anything else is reported as an error.
function parseDevConsoleLine(raw) {
  const line = String(raw == null ? '' : raw).trim();
  if (!line) return { kind: 'empty' };
  if (line === '?' || line.toLowerCase() === 'help') return { kind: 'help' };

  const helpMatch = line.match(/^(?:\?|help)\s+(.+)$/i);
  if (helpMatch) return { kind: 'group-help', group: helpMatch[1].trim() };

  // "update:?" and "widget:?" are the shorthand group help forms.
  if (line.endsWith('?')) {
    const group = line.slice(0, -1).replace(/:$/, '').trim();
    if (group && group.indexOf(':') === -1) return { kind: 'group-help', group };
  }

  if (line.indexOf(':') === -1) {
    if (line === 'status' || line === 'clear') return { kind: 'command', key: line, args: {} };
    return { kind: 'error', message: 'Unknown command "' + line + '". Try ? for help.' };
  }

  const tokens = line.split(':').map((token) => token.trim());
  const group = tokens[0];
  const action = tokens[1] || '';
  if (!action) return { kind: 'error', message: 'Unknown command "' + line + '". Try ? for help.' };

  if (group === 'update') {
    return { kind: 'command', key: 'update:' + action, args: { action, value: tokens.slice(2).join(':') } };
  }
  if (group === 'popup') {
    return { kind: 'command', key: 'popup:' + action, args: { action, value: tokens.slice(2).join(':') } };
  }
  if (group === 'layoutBounds') {
    return { kind: 'command', key: 'layoutBounds:set', args: { action, value: action.toLowerCase() } };
  }
  if (group === 'widget') {
    return {
      kind: 'command',
      key: 'widget:' + action,
      args: { action: (tokens[2] || '').toLowerCase(), value: tokens.slice(3).join(':') }
    };
  }
  if (group.toLowerCase() === 'whatsnew') {
    const flag = action.toLowerCase();
    return { kind: 'command', key: 'whatsNew:set', args: { action: flag, value: flag } };
  }
  if (group.toLowerCase() === 'onboarding') {
    // onboarding:close is accepted alongside open/reset/complete.
    const flag = action.toLowerCase();
    return { kind: 'command', key: 'onboarding:set', args: { action: flag, value: flag } };
  }
  if (group.toLowerCase() === 'tutorial') {
    const flag = action.toLowerCase();
    return { kind: 'command', key: 'tutorial:' + flag, args: { action: flag, value: flag } };
  }
  if (group.toLowerCase() === 'sync') {
    const flag = action.toLowerCase();
    return { kind: 'command', key: 'sync:' + flag, args: { action: flag, value: tokens.slice(2).join(':') } };
  }
  return { kind: 'error', message: 'Unknown command "' + line + '". Try ? for help.' };
}

function normalizeLines(result) {
  if (result == null) return [];
  if (Array.isArray(result)) return result.map((line) => String(line));
  return [String(result)];
}

const DEFAULT_OUTPUT = (text) => process.stdout.write(text);

function createDevConsole(options = {}) {
  const handlers = options.handlers || {};
  const write = typeof options.write === 'function' ? options.write : DEFAULT_OUTPUT;
  let queue = Promise.resolve();

  async function run(raw) {
    const parsed = parseDevConsoleLine(raw);
    let lines = [];

    if (parsed.kind === 'help') {
      lines = formatHelp();
    } else if (parsed.kind === 'group-help') {
      lines = formatGroupHelp(parsed.group);
    } else if (parsed.kind === 'error') {
      lines = [parsed.message];
    } else if (parsed.kind === 'command') {
      const handler = handlers[parsed.key];
      if (typeof handler !== 'function') {
        lines = ['Unknown command "' + String(raw).trim() + '". Try ? for help.'];
      } else {
        try {
          lines = normalizeLines(await handler(parsed.args, parsed));
        } catch (err) {
          lines = ['Command failed: ' + ((err && err.message) || err)];
        }
      }
    }

    for (const line of lines) write(line + '\n');
    return { ok: parsed.kind !== 'error', lines, parsed };
  }

  // Commands can be async (a simulated install, a prompt answer), so submissions
  // are serialized: one line finishes printing before the next prompt returns.
  function submit(raw) {
    queue = queue.then(() => run(raw));
    return queue;
  }

  return {
    run,
    submit,
    parse: parseDevConsoleLine,
    help: formatHelp,
    groupHelp: formatGroupHelp
  };
}

// Attaches the console to the terminal that started the app. Piped output has no
// TTY, so it is skipped instead of swallowing stdin meant for another process.
function startDevConsole(options = {}) {
  const input = options.input || process.stdin;
  const output = options.output || process.stdout;
  if (!input || typeof input.on !== 'function' || !input.isTTY) return null;

  const readline = require('readline');
  const consoleApi = createDevConsole({
    handlers: options.handlers,
    write: (text) => output.write(text)
  });

  output.write('\n');
  for (const line of formatHelp()) output.write(line + '\n');
  output.write('\n');

  const rl = readline.createInterface({ input, output, terminal: true, prompt: 'napture> ' });
  let closed = false;
  rl.on('line', (line) => {
    consoleApi.submit(line).catch(() => {}).then(() => {
      if (!closed) rl.prompt();
    });
  });
  rl.on('close', () => {
    closed = true;
    output.write('\n[dev] console closed. Napture keeps running.\n');
  });
  rl.prompt();

  return Object.assign({}, consoleApi, {
    close: () => rl.close(),
    rl
  });
}

module.exports = {
  GROUPS,
  POPUP_NAMES,
  POPUP_PRESETS,
  buildDevUpdateResult,
  createDevConsole,
  formatGroupHelp,
  formatHelp,
  normalizeDevVersion,
  parseDevConsoleLine,
  startDevConsole
};
