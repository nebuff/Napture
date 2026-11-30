# Optional bundled Widevine CDM

Packaged Napture builds use castlabs' Electron for Content Security, which
downloads and updates the Widevine CDM automatically on first launch. The
directory below is only needed when the CDM must be bundled with the app, for
example to support offline installs.

Chromium loads a bundled CDM from a `WidevineCdm` directory beside the
executable:

- Windows / Linux: `WidevineCdm/` next to the Napture executable
- macOS: `Napture.app/Contents/MacOS/WidevineCdm/`

`electron-builder` copies this directory there during packaging. Put the
licensed CDM files here before building:

```
napture/build/widevine/
  manifest.json
  _platform_specific/
    linux_x64/libwidevinecdm.so
    win_x64/widevinecdm.dll
    mac_x64/libwidevinecdm.dylib
    mac_arm64/libwidevinecdm.dylib
```

Only the directory for the build's platform and architecture is needed.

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
