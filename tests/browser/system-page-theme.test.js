const { isSystemPageUrl, pickWindowTint, buildTintPayload } = require('../../napture/system-page-theme');

describe('System page dynamic-background tint', () => {
  it('recognises only the full-page system surfaces', () => {
    expect(isSystemPageUrl('napture://settings')).toBe(true);
    expect(isSystemPageUrl('napture://history/')).toBe(true);
    expect(isSystemPageUrl('ne://downloads')).toBe(true);
    expect(isSystemPageUrl('napture://grimoire')).toBe(true);
    expect(isSystemPageUrl('napture://welcome')).toBe(false);
    expect(isSystemPageUrl('napture://about')).toBe(true);
    expect(isSystemPageUrl('napture://keyboard')).toBe(false);
    expect(isSystemPageUrl('https://settings/')).toBe(false);
    expect(isSystemPageUrl('')).toBe(false);
  });

  it('uses the most recent website tone and skips system tabs', () => {
    const tint = pickWindowTint([
      { url: 'napture://history', internal: true, tone: null },
      { url: 'https://example.com/', internal: false, tone: '#1a2b3c' }
    ]);

    expect(tint).toBe('#1a2b3c');
  });

  it('returns neutral when the most recent website has no tone', () => {
    const tint = pickWindowTint([
      { url: 'napture://settings', internal: true, tone: null },
      { url: 'https://neutral.example/', internal: false, tone: null }
    ]);

    expect(tint).toBeNull();
  });

  it('does not fall back past a tab whose view is gone', () => {
    const tint = pickWindowTint([
      { url: '', internal: false, tone: null },
      { url: 'https://old.example/', internal: false, tone: '#ff0000' }
    ]);

    expect(tint).toBeNull();
  });

  it('honours the master toggle and flags light tones for the light theme', () => {
    expect(buildTintPayload('#1a2b3c', false)).toEqual({ enabled: false, color: null, isLight: false });

    const light = buildTintPayload('#f0f0f0', true);
    expect(light.enabled).toBe(true);
    expect(light.color).toBe('#f0f0f0');
    expect(light.isLight).toBe(true);

    expect(buildTintPayload(null, true)).toEqual({ enabled: true, color: null, isLight: false });
  });
});
