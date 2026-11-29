const fs = require('fs');
const path = require('path');
const { cmakeListsContent } = require('../../scripts/native-cmake');

const probe = fs.readFileSync(
  path.resolve(__dirname, '../../napture/src/native/chrome_runtime_probe.cpp'),
  'utf8'
);
const manifest = JSON.parse(fs.readFileSync(
  path.resolve(__dirname, '../fixtures/chrome-probe/extension/manifest.json'),
  'utf8'
));
const workflow = fs.readFileSync(
  path.resolve(__dirname, '../../.github/workflows/chrome-runtime-probe.yml'),
  'utf8'
);

describe('CEF Chrome-runtime extension probe', () => {
  test('uses Chrome runtime and tests with and without the Chrome toolbar', () => {
    expect(probe).toContain('CEF_RUNTIME_STYLE_CHROME');
    expect(probe).toContain('CEF_CTT_NORMAL');
    expect(probe).toContain('CEF_CTT_NONE');
    expect(probe).toContain('GetWindowRuntimeStyle');
    expect(probe).toContain('GetBrowserRuntimeStyle');
  });

  test('loads the fixture through Chromium command-line switches', () => {
    expect(probe).toContain('load-extension');
    expect(probe).toContain('NAPTURE_PROBE_EXTENSION');
    expect(probe).toContain('PROBE_EXTENSIONS:');
    expect(manifest.manifest_version).toBe(3);
    expect(manifest.content_scripts[0].js).toContain('content.js');
  });

  test('builds the probe and runs it under Xvfb in CI', () => {
    expect(cmakeListsContent('cef_binary_test')).toContain('napture-chrome-probe');
    expect(workflow).toContain('napture-chrome-probe');
    expect(workflow).toContain('xvfb-run');
    expect(workflow).toContain('PROBE_TITLE:EXTENSION_RAN');
    expect(workflow).toContain('PROBE_TOOLBAR:none');
    expect(workflow).toContain('PROBE_EXTENSIONS:Napture CEF Chrome Runtime Probe');
    expect(workflow).toContain('chrome://extensions');
  });
});
