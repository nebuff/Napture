const { cmakeListsContent } = require('../../scripts/native-cmake');

describe('native CEF CMake project', () => {
  const cmake = cmakeListsContent(
    'cef_binary_158.0.6+g23f1736+chromium-158.0.8127.89_linuxarm64_minimal'
  );

  test('compiles CEF 158 headers as C++20 with CEF target properties', () => {
    expect(cmake).toContain('set(CMAKE_CXX_STANDARD 20)');
    expect(cmake).toContain('SET_EXECUTABLE_TARGET_PROPERTIES(napture-native)');
    expect(cmake).not.toContain('CMAKE_CXX_STANDARD 17');
  });

  test('forces arm64 and strips x86-only compiler flags', () => {
    expect(cmake).toContain('CMAKE_SYSTEM_PROCESSOR MATCHES "^(aarch64|arm64|ARM64)$"');
    expect(cmake).toContain('list(REMOVE_ITEM CEF_COMPILER_FLAGS -m64 -march=x86-64)');
  });

  test('keeps the macOS helper bundle and rpaths', () => {
    expect(cmake).toContain('add_executable(napture_helper helper_main.cpp)');
    expect(cmake).toContain('INSTALL_RPATH "@executable_path/../Frameworks"');
    expect(cmake).toContain('INSTALL_RPATH "@executable_path/../../../../Frameworks"');
  });
});
