// Permission prompt model.
//
// Napture used to grant every supported permission silently. The prompt system
// turns the user-facing permissions (camera, microphone, notifications,
// location, clipboard reads, Bluetooth, Encrypted Media and NFC) into an
// explicit decision that can be remembered per site and container. Everything here is pure so the main process and the
// tests can share the exact same rules.

const PERMISSION_KINDS = {
  camera: {
    media: 'video',
    deviceKind: 'videoinput',
    names: ['camera'],
    choices: ['allow', 'once', 'block']
  },
  microphone: {
    media: 'audio',
    deviceKind: 'audioinput',
    names: ['microphone'],
    choices: ['allow', 'once', 'block']
  },
  notifications: {
    media: null,
    deviceKind: '',
    names: ['notifications'],
    choices: ['block', 'allow']
  },
  geolocation: {
    media: null,
    deviceKind: '',
    names: ['location'],
    // "Allow this time" keeps the grant for the current visit only, so a site
    // whose setting is "Ask every time" can grant temporary location access.
    choices: ['allow', 'once', 'block']
  },
  clipboard: {
    media: null,
    deviceKind: '',
    names: ['clipboard'],
    choices: ['block', 'allow']
  },
  bluetooth: {
    media: null,
    deviceKind: '',
    names: ['bluetooth'],
    choices: ['block', 'allow']
  },
  // Electron reports the Encrypted Media Extensions API as `mediaKeySystem`;
  // the user-facing name is the DRM/protected-content permission.
  'encrypted-media': {
    media: null,
    deviceKind: '',
    names: ['encrypted-media'],
    choices: ['block', 'allow']
  },
  nfc: {
    media: null,
    deviceKind: '',
    names: ['nfc'],
    choices: ['block', 'allow']
  },
  // Screen mirroring never remembers a decision: every share starts with the
  // user picking a screen or one of the Napture tabs.
  screen: {
    media: 'display',
    deviceKind: '',
    names: ['screen'],
    choices: ['allow', 'block']
  }
};

function mediaTypesFromDetails(details) {
  return Array.isArray(details && details.mediaTypes) ? details.mediaTypes : [];
}

// Electron reports one `media` request that may cover video, audio or both.
// A camera prompt is shown when video is involved; the user-facing name list
// still records the microphone so Settings reflects everything that was
// granted by allowing the request.
function describePermissionRequest(permission, details) {
  if (permission === 'media') {
    const types = mediaTypesFromDetails(details);
    const wantsVideo = types.length === 0 || types.includes('video');
    const wantsAudio = types.length === 0 || types.includes('audio');
    if (wantsVideo) {
      return wantsAudio
        ? { kind: 'camera', names: ['camera', 'microphone'], choices: ['allow', 'once', 'block'] }
        : { kind: 'camera', names: ['camera'], choices: ['allow', 'once', 'block'] };
    }
    if (wantsAudio) {
      return { kind: 'microphone', names: ['microphone'], choices: ['allow', 'once', 'block'] };
    }
    return null;
  }

  if (permission === 'display-capture') {
    return { kind: 'screen', names: ['screen'], choices: ['allow', 'block'] };
  }
  if (permission === 'notifications') {
    return { kind: 'notifications', names: ['notifications'], choices: ['block', 'allow'] };
  }
  if (permission === 'geolocation') {
    return { kind: 'geolocation', names: ['location'], choices: ['allow', 'once', 'block'] };
  }
  if (permission === 'clipboard-read') {
    return { kind: 'clipboard', names: ['clipboard'], choices: ['block', 'allow'] };
  }
  if (permission === 'bluetooth') {
    return { kind: 'bluetooth', names: ['bluetooth'], choices: ['block', 'allow'] };
  }
  if (permission === 'mediaKeySystem') {
    return { kind: 'encrypted-media', names: ['encrypted-media'], choices: ['block', 'allow'] };
  }
  if (permission === 'nfc') {
    return { kind: 'nfc', names: ['nfc'], choices: ['block', 'allow'] };
  }
  return null;
}

function permissionKindForName(name) {
  for (const [kind, config] of Object.entries(PERMISSION_KINDS)) {
    if (config.names.includes(name)) return kind;
  }
  return '';
}

// The stored decision is per permission name. A request that covers several
// names is only granted from the store when every name is already allowed; any
// recorded block denies the whole request.
function summarizeStoredDecisions(decisions) {
  const list = Array.isArray(decisions) ? decisions : [];
  if (list.includes('block')) return 'block';
  if (list.length > 0 && list.every((decision) => decision === 'allow')) return 'allow';
  return null;
}

function normalizeChoice(choice, kind) {
  const config = PERMISSION_KINDS[kind];
  if (!config) return '';
  return config.choices.includes(choice) ? choice : '';
}

// Device rows for the camera/microphone panel. Chromium hides labels until the
// site is granted media, so unnamed devices get a stable fallback name instead
// of an empty row.
function describePromptDevices(devices, kind, labels = {}) {
  const config = PERMISSION_KINDS[kind];
  if (!config || !config.deviceKind) return [];
  const list = Array.isArray(devices) ? devices : [];
  const seen = new Set();
  const out = [];
  for (const device of list) {
    if (!device || typeof device !== 'object') continue;
    if (device.kind && device.kind !== config.deviceKind) continue;
    const id = typeof device.deviceId === 'string' ? device.deviceId : '';
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const fallback = config.deviceKind === 'videoinput'
      ? `${labels.camera || 'Camera'} ${out.length + 1}`
      : `${labels.microphone || 'Microphone'} ${out.length + 1}`;
    out.push({ id, label: String(device.label || '').trim() || fallback });
  }
  return out;
}

// The screen prompt answers with the source the user picked. The tab id is
// checked against the live Napture tabs in the main process before it is used,
// so this only enforces the shape of the answer.
function normalizeDisplaySource(answer) {
  if (!answer) return null;
  if (answer.source === 'screen') return { source: 'screen' };
  if (answer.source === 'tab') {
    const tabId = String(answer.tabId || '');
    return tabId ? { source: 'tab', tabId } : null;
  }
  return null;
}

const VALID_ANSWERS = ['allow', 'once', 'block', 'dismiss'];

function isValidAnswer(answer, kind) {
  if (answer === 'dismiss') return true;
  return normalizeChoice(answer, kind) !== '';
}

module.exports = {
  PERMISSION_KINDS,
  VALID_ANSWERS,
  describePermissionRequest,
  permissionKindForName,
  summarizeStoredDecisions,
  normalizeChoice,
  describePromptDevices,
  normalizeDisplaySource,
  isValidAnswer
};
