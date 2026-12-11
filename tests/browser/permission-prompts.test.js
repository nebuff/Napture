const prompts = require('../../napture/permission-prompts');

describe('Permission prompt model', () => {
  it('maps media requests to camera and microphone prompts', () => {
    expect(prompts.describePermissionRequest('media', { mediaTypes: ['video'] })).toEqual({
      kind: 'camera',
      names: ['camera'],
      choices: ['allow', 'once', 'block']
    });
    expect(prompts.describePermissionRequest('media', { mediaTypes: ['audio'] })).toEqual({
      kind: 'microphone',
      names: ['microphone'],
      choices: ['allow', 'once', 'block']
    });
    expect(prompts.describePermissionRequest('media', {})).toEqual({
      kind: 'camera',
      names: ['camera', 'microphone'],
      choices: ['allow', 'once', 'block']
    });
  });

  it('uses block/allow for normal permissions and ignores silent ones', () => {
    expect(prompts.describePermissionRequest('notifications')).toEqual({
      kind: 'notifications',
      names: ['notifications'],
      choices: ['block', 'allow']
    });
    expect(prompts.describePermissionRequest('geolocation').names).toEqual(['location']);
    expect(prompts.describePermissionRequest('clipboard-read').names).toEqual(['clipboard']);
    expect(prompts.describePermissionRequest('bluetooth')).toEqual({
      kind: 'bluetooth',
      names: ['bluetooth'],
      choices: ['block', 'allow']
    });
    expect(prompts.describePermissionRequest('mediaKeySystem')).toEqual({
      kind: 'encrypted-media',
      names: ['encrypted-media'],
      choices: ['block', 'allow']
    });
    expect(prompts.describePermissionRequest('nfc').names).toEqual(['nfc']);
    expect(prompts.describePermissionRequest('clipboard-write')).toBeNull();
    expect(prompts.describePermissionRequest('fullscreen')).toBeNull();
  });

  it('asks for a source when a site wants to mirror the screen', () => {
    expect(prompts.describePermissionRequest('display-capture', { mediaTypes: ['video'] })).toEqual({
      kind: 'screen',
      names: ['screen'],
      choices: ['allow', 'block']
    });
    expect(prompts.normalizeDisplaySource({ source: 'screen' })).toEqual({ source: 'screen' });
    expect(prompts.normalizeDisplaySource({ source: 'tab', tabId: 'tab-2' })).toEqual({ source: 'tab', tabId: 'tab-2' });
    expect(prompts.normalizeDisplaySource({ source: 'tab' })).toBeNull();
    expect(prompts.normalizeDisplaySource({ source: 'window' })).toBeNull();
    expect(prompts.normalizeDisplaySource(null)).toBeNull();
    expect(prompts.isValidAnswer('allow', 'screen')).toBe(true);
    expect(prompts.isValidAnswer('once', 'screen')).toBe(false);
  });

  it('lets one recorded block deny a multi-name request', () => {
    expect(prompts.summarizeStoredDecisions(['allow', 'allow'])).toBe('allow');
    expect(prompts.summarizeStoredDecisions(['allow', 'block'])).toBe('block');
    expect(prompts.summarizeStoredDecisions(['block', 'allow'])).toBe('block');
    expect(prompts.summarizeStoredDecisions(['allow', null])).toBeNull();
    expect(prompts.summarizeStoredDecisions([])).toBeNull();
  });

  it('accepts only choices that belong to the prompt', () => {
    expect(prompts.isValidAnswer('allow', 'camera')).toBe(true);
    expect(prompts.isValidAnswer('once', 'microphone')).toBe(true);
    expect(prompts.isValidAnswer('once', 'notifications')).toBe(false);
    expect(prompts.isValidAnswer('block', 'notifications')).toBe(true);
    expect(prompts.isValidAnswer('dismiss', 'camera')).toBe(true);
    expect(prompts.isValidAnswer('maybe', 'camera')).toBe(false);
  });

  it('labels unnamed devices with a numbered fallback', () => {
    const devices = prompts.describePromptDevices([
      { kind: 'videoinput', deviceId: 'cam-1', label: '' },
      { kind: 'videoinput', deviceId: 'cam-2', label: 'USB Camera' },
      { kind: 'audioinput', deviceId: 'mic-1', label: 'Mic' }
    ], 'camera', { camera: 'Camera' });

    expect(devices).toEqual([
      { id: 'cam-1', label: 'Camera 1' },
      { id: 'cam-2', label: 'USB Camera' }
    ]);
  });
});
