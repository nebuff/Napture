# Widevine CDM for packaged builds

Chromium does not ship a Widevine CDM. Electron loads one for packaged apps
from a `WidevineCdm` directory beside the executable:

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
