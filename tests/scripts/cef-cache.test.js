const { cacheSlug } = require('../../scripts/build-native-engine');

describe('CEF cache keys', () => {
  test('turns an archive name into a stable cache-key slug', () => {
    expect(cacheSlug('cef_binary_158.0.6+g23f1736+chromium-158.0.8127.89_linux64_minimal.tar.bz2'))
      .toBe('cef_binary_158.0.6-g23f1736-chromium-158.0.8127.89_linux64_minimal');
  });

  test('keeps keys free of separators that make them hard to read', () => {
    expect(cacheSlug('cef binary, x64.tar.bz2')).toBe('cef-binary-x64');
  });
});
