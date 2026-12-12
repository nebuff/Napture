const fs = require('fs');
const path = require('path');
const vm = require('vm');
const {
  POPUP_TOKENS,
  parseColor,
  buildSitePalette,
  applySitePalette,
  clearSitePalette
} = require('../../napture/site-palette');

const designSystem = fs.readFileSync(
  path.join(__dirname, '../../napture/styles/design-system.css'),
  'utf8'
);
const paletteSource = fs.readFileSync(
  path.join(__dirname, '../../napture/site-palette.js'),
  'utf8'
);

function fakeElement() {
  const values = {};
  return {
    values,
    style: {
      setProperty(name, value) { values[name] = value; },
      removeProperty(name) { delete values[name]; }
    }
  };
}

describe('Site popup palette', () => {
  it('parses the hex and rgb tones pages report', () => {
    expect(parseColor('#1e3a5f')).toEqual({ r: 30, g: 58, b: 95 });
    expect(parseColor('#f00')).toEqual({ r: 255, g: 0, b: 0 });
    expect(parseColor('rgb(12, 34, 56)')).toEqual({ r: 12, g: 34, b: 56 });
    expect(parseColor('rgba(12, 34, 56, 0.8)')).toEqual({ r: 12, g: 34, b: 56 });
    expect(parseColor('rebeccapurple')).toBeNull();
    expect(parseColor(null)).toBeNull();
  });

  it('builds a dark tinted surface for a dark page tone', () => {
    const palette = buildSitePalette('#1e3a5f');

    expect(palette.isLight).toBe(false);
    expect(palette.tokens['--nb-popup-bg']).toMatch(/^hsl\(21\d?,/);
    expect(palette.tokens['--nb-popup-bg']).toContain('13%');
    expect(palette.tokens['--nb-popup-glass']).toMatch(/^hsla\(21\d?,/);
    expect(palette.tokens['--nb-popup-glass']).toContain('0.82');
    expect(palette.tokens['--nb-popup-text']).toContain('96%');
    expect(palette.tokens['--nb-popup-border']).toContain('hsla(');
    Object.keys(palette.tokens).forEach((name) => {
      expect(POPUP_TOKENS).toContain(name);
    });
  });

  it('builds a light surface for a light page tone', () => {
    const palette = buildSitePalette('#f4f5f7');

    expect(palette.isLight).toBe(true);
    expect(palette.tokens['--nb-popup-bg']).toContain('96%');
    expect(palette.tokens['--nb-popup-glass']).toContain('96%');
    expect(palette.tokens['--nb-popup-glass']).toContain('0.88');
    expect(palette.tokens['--nb-popup-text']).toContain('12%');
    expect(palette.tokens['--nb-popup-hover']).toContain('89%');
  });

  it('keeps a neutral page neutral instead of inventing a hue', () => {
    const palette = buildSitePalette('#808080');
    expect(palette.tokens['--nb-popup-bg']).toBe('hsl(0, 0%, 13%)');
  });

  it('applies and clears the palette through inline custom properties', () => {
    const element = fakeElement();
    const palette = buildSitePalette('#123456');

    applySitePalette(element, palette);
    expect(element.values['--nb-popup-bg']).toBe(palette.tokens['--nb-popup-bg']);
    expect(element.values['--nb-popup-divider']).toBe(palette.tokens['--nb-popup-divider']);

    clearSitePalette(element);
    POPUP_TOKENS.forEach((name) => {
      expect(element.values[name]).toBeUndefined();
    });
  });

  it('defines the neutral fallbacks the palette overrides', () => {
    POPUP_TOKENS.forEach((name) => {
      expect(designSystem).toContain(`${name}:`);
    });
    expect(designSystem).toMatch(/\.nb-menu \{[^}]*background:\s*var\(--nb-popup-glass,\s*var\(--nb-popup-bg\)\)/);
    expect(designSystem).toMatch(/\.nb-menu \{[^}]*border:\s*1px solid var\(--nb-popup-border\)/);
    expect(designSystem).toContain('--nb-popup-bg: #12131a;');
    expect(designSystem).toContain('--nb-popup-glass: rgba(18, 19, 26, 0.82);');
    expect(designSystem).toContain('--nb-popup-shadow: none;');
  });

  it('loads as a plain browser script without CommonJS', () => {
    const sandbox = { window: {} };
    vm.runInNewContext(paletteSource, sandbox);
    expect(typeof sandbox.window.NaptureSitePalette.buildSitePalette).toBe('function');
    expect(sandbox.window.NaptureSitePalette.POPUP_TOKENS).toEqual(POPUP_TOKENS);
  });
});
