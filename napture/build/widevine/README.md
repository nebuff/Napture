# Optional bundled Widevine CDM

Packaged Napture builds use castlabs' Electron for Content Security, which
downloads and updates the Widevine CDM automatically on first launch. The
directory below is only needed when the CDM must be bundled with the app, for
example to support offline installs.

Chromium loads a bundled CDM from a `WidevineCdm` directory beside the
executable, so `electron-builder` copies this directory to `WidevineCdm/` next
to the Napture executable on Windows and Linux. Put the licensed CDM files here
before building:

```
napture/build/widevine/
  manifest.json
  _platform_specific/
    linux_x64/libwidevinecdm.so
    win_x64/widevinecdm.dll
```

Only the directory for the build's platform and architecture is needed.

macOS builds do not bundle the CDM. Chromium looks for it inside
`Napture.app/Contents/MacOS/`, and codesign treats everything in that directory
as nested code, so the CDM's `manifest.json` fails the ad-hoc signature with
`code object is not signed at all`. macOS builds rely on the ECS component
updater, which downloads the CDM on first launch.

CDM files are covered by Widevine's licence. Napture does not redistribute
them: obtain the files and the required licence from Widevine (or an authorised
integration provider) before adding them here. They are git-ignored so they are
never committed by accident.

For source runs, Napture reuses the CDM already installed by Google Chrome,
Chromium, Microsoft Edge or Brave. Set `NAPTURE_WIDEVINE_CDM_PATH` to the
directory containing `manifest.json` to use a specific CDM instead.

To skip the component-updater download entirely, place the licensed files here
and package the app; Electron for Content Security uses a bundled CDM as a
pre-installed component.
