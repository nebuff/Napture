const { inspectVersions } = require('../../scripts/verify-engine');

function validState(overrides = {}) {
  return {
    packageJson: { devDependencies: { electron: '46.0.0-alpha.13' } },
    lock: {
      packages: {
        '': { devDependencies: { electron: '46.0.0-alpha.13' } },
        'node_modules/electron': { version: '46.0.0-alpha.13' }
      }
    },
    versions: { electronVersion: '46.0.0-alpha.13', chromiumVersion: '160.0.8168.0' },
    naptureVersions: { electronVersion: '46.0.0-alpha.13', chromiumVersion: '160.0.8168.0' },
    installedElectron: '46.0.0-alpha.13',
    chromiumVersion: '160.0.8168.0',
    ...overrides
  };
}

describe('engine version verification', () => {
  test('accepts a consistent checkout', () => {
    expect(inspectVersions(validState())).toEqual([]);
  });

  test('rejects a range instead of an exact Electron pin', () => {
    const errors = inspectVersions(validState({
      packageJson: { devDependencies: { electron: '^46.0.0-alpha.13' } }
    }));
    expect(errors.some((error) => error.includes('pin Electron exactly'))).toBe(true);
  });

  test('rejects a lockfile that pins a different Electron', () => {
    const state = validState();
    state.lock.packages['node_modules/electron'].version = '45.5.0';

    const errors = inspectVersions(state);
    expect(errors.some((error) => error.includes('package-lock.json pins Electron 45.5.0'))).toBe(true);
  });

  test('rejects node_modules that do not match the pin', () => {
    const errors = inspectVersions(validState({ installedElectron: '45.5.0' }));
    expect(errors.some((error) => error.includes('node_modules contains Electron 45.5.0'))).toBe(true);
  });

  test('rejects versions.json entries from a different engine', () => {
    const errors = inspectVersions(validState({
      versions: { electronVersion: '45.5.0', chromiumVersion: '156.0.8078.109' }
    }));

    expect(errors.some((error) => error.includes('versions.json declares Electron 45.5.0'))).toBe(true);
    expect(errors.some((error) => error.includes('versions.json declares Chromium 156.0.8078.109'))).toBe(true);
  });

  test('rejects a missing install', () => {
    const errors = inspectVersions(validState({ installedElectron: null, chromiumVersion: null }));
    expect(errors.some((error) => error.includes('run npm ci'))).toBe(true);
  });
});
