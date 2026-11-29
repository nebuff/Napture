// Generates the CMake project for the native CEF engine. Keep this separate
// from build-native-engine.js so the platform flags can be tested without
// downloading a CEF distribution.
function cmakeListsContent(cefVersion) {
  return `cmake_minimum_required(VERSION 3.15)
project(NaptureNative)

# CEF 158 headers use C++20 (std::derived_from, std::same_as, ...).
set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)

# CEF's arch detection only checks for "arm64". Linux reports "aarch64" and
# falls through to the pointer-size check, which selects x86_64 and adds -m64.
if(CMAKE_SYSTEM_PROCESSOR MATCHES "^(aarch64|arm64|ARM64)$")
    set(PROJECT_ARCH "arm64")
endif()

# Set CEF Root
set(CEF_ROOT "\${CMAKE_CURRENT_SOURCE_DIR}/../../../.deps/${cefVersion}")
set(CMAKE_MODULE_PATH \${CMAKE_MODULE_PATH} "\${CEF_ROOT}/cmake")

# Find CEF
find_package(CEF REQUIRED)

if(NOT WIN32)
    set(CMAKE_C_FLAGS "")
    set(CMAKE_CXX_FLAGS "")
endif()

# Some CEF distributions still add x86-64 flags based on pointer size even
# when PROJECT_ARCH is arm64. Strip them before the wrapper is configured.
if(PROJECT_ARCH STREQUAL "arm64")
    list(REMOVE_ITEM CEF_COMPILER_FLAGS -m64 -march=x86-64)
    list(REMOVE_ITEM CEF_LINKER_FLAGS -m64)
endif()

add_subdirectory(\${CEF_ROOT}/libcef_dll libcef_dll_wrapper)

# CEF binary targets
if(WIN32)
    add_library(libcef SHARED IMPORTED)
    set_target_properties(libcef PROPERTIES IMPORTED_LOCATION "\${CEF_ROOT}/Release/libcef.dll")
    set_target_properties(libcef PROPERTIES IMPORTED_IMPLIB "\${CEF_ROOT}/Release/libcef.lib")
elseif(APPLE)
    add_library(libcef SHARED IMPORTED)
    set_target_properties(libcef PROPERTIES IMPORTED_LOCATION "\${CEF_ROOT}/Release/Chromium Embedded Framework.framework/Chromium Embedded Framework")
else()
    add_library(libcef SHARED IMPORTED)
    set_target_properties(libcef PROPERTIES IMPORTED_LOCATION "\${CEF_ROOT}/Release/libcef.so")
endif()

# Source files
set(NAPTURE_SOURCES
    main.cpp
    browser_window.cpp
    native_store.cpp
    scheme_handler.cpp
)

# Add executable
if(WIN32)
    add_executable(napture-native WIN32 \${NAPTURE_SOURCES})
elseif(APPLE)
    add_executable(napture-native \${NAPTURE_SOURCES})
    # One helper binary is copied into the GPU, plugin and renderer bundles that
    # CEF expects inside Napture.app.
    add_executable(napture_helper helper_main.cpp)
else()
    add_executable(napture-native \${NAPTURE_SOURCES})
endif()

# Apply CEF's own compiler flags (including /std:c++20 or -std=c++20), defines,
# include paths and linker flags. Without this our targets keep CMake's default
# C++ standard and CEF 158's headers fail to compile.
SET_EXECUTABLE_TARGET_PROPERTIES(napture-native)
target_link_libraries(napture-native PRIVATE libcef_dll_wrapper libcef \${CEF_STANDARD_LIBS})

if(UNIX AND NOT APPLE)
    # Linux-only diagnostic used by the Chrome-runtime extension probe workflow.
    add_executable(napture-chrome-probe chrome_runtime_probe.cpp)
    SET_EXECUTABLE_TARGET_PROPERTIES(napture-chrome-probe)
    target_link_libraries(napture-chrome-probe PRIVATE libcef_dll_wrapper libcef \${CEF_STANDARD_LIBS})
endif()

if(APPLE)
    SET_EXECUTABLE_TARGET_PROPERTIES(napture_helper)
    target_link_libraries(napture_helper PRIVATE libcef_dll_wrapper libcef \${CEF_STANDARD_LIBS})
    set_target_properties(napture_helper PROPERTIES
        BUILD_WITH_INSTALL_RPATH TRUE
        # Contents/Frameworks/Helper.app/Contents/MacOS -> Contents/Frameworks
        INSTALL_RPATH "@executable_path/../../../../Frameworks"
    )
    set_target_properties(napture-native PROPERTIES
        BUILD_WITH_INSTALL_RPATH TRUE
        INSTALL_RPATH "@executable_path/../Frameworks"
    )
endif()

# Copy CEF Release binaries and Resources to the build output directory
if(WIN32)
    add_custom_command(
        TARGET napture-native POST_BUILD
        COMMAND \${CMAKE_COMMAND} -E copy_directory
        "\${CEF_ROOT}/Release/" "$<TARGET_FILE_DIR:napture-native>"
        COMMAND \${CMAKE_COMMAND} -E copy_directory
        "\${CEF_ROOT}/Resources/" "$<TARGET_FILE_DIR:napture-native>"
    )
elseif(UNIX AND NOT APPLE)
    add_custom_command(
        TARGET napture-native POST_BUILD
        COMMAND \${CMAKE_COMMAND} -E copy_directory
        "\${CEF_ROOT}/Release/" "$<TARGET_FILE_DIR:napture-native>"
        COMMAND \${CMAKE_COMMAND} -E copy_directory
        "\${CEF_ROOT}/Resources/" "$<TARGET_FILE_DIR:napture-native>"
    )
endif()
`;
}

module.exports = { cmakeListsContent };
