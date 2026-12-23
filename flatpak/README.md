# Flatpak

Manifest and metadata for the Napture Flatpak (`xyz.napture.Napture`), built
on `org.electronjs.Electron2.BaseApp` 26.08 with zypak.

## Local build and run

Install `flatpak`, `flatpak-builder`, the Freedesktop 26.08 runtime/SDK, the
Electron2 BaseApp 26.08 and the Node 24 SDK extension, then add Flathub:

```sh
flatpak remote-add --if-not-exists --user flathub https://dl.flathub.org/repo/flathub.flatpakrepo
flatpak install --user flathub org.freedesktop.Platform//26.08 org.freedesktop.Sdk//26.08 \
  org.freedesktop.Sdk.Extension.node24//26.08 org.electronjs.Electron2.BaseApp//26.08
```

From this directory (`flatpak/`):

```sh
flatpak-builder --user --install --force-clean build-dir xyz.napture.Napture.yml
flatpak run xyz.napture.Napture
```

The manifest builds the checked-out git tree with `npm ci --offline` and
`electron-builder --linux --dir` and installs the unpacked app into `/app/main`.
`flatpak/generated-sources.json` is the offline npm cache and helper scripts
generated from `package-lock.json`:

```sh
flatpak-node-generator npm ../package-lock.json -o generated-sources.json
```

The castlabs Electron 46.0.0-alpha.15+wvcus archives are listed in the manifest
so electron-builder can use them from its cache without network access. Update
their URLs, checksums and cache folder when `package.json` changes the Electron
version.

## Local checks that were run

- `npm ci --no-audit --no-fund`
- `npx electron-builder --linux --dir --x64 --publish never` (produces
  `dist/linux-unpacked/napture`, the executable the wrapper starts)
- `npm test` (includes `tests/browser/flatpak.test.js` for Flatpak detection,
  disabled updater handlers and the Flatpak settings page)
- Manifest YAML parse and metadata checks

The Flatpak build itself was not run on the development machine because
`flatpak` and `flatpak-builder` could not be installed there. Run the commands
above on a machine with Flatpak installed before publishing.

## Before Flathub submission

- Replace the `type: dir` source in `xyz.napture.Napture.yml` with a `type: git`
  source pinned to a commit of `https://github.com/nebuff/Napture.git`. The
  manifest in this repository is set up for local builds from the working tree.
- Regenerate `generated-sources.json` with the pinned `flatpak-node-generator`
  used by Flathub if the lockfile changes.
- Check the manifest with `flatpak-builder --show-manifest` and
  `flatpak-builder-lint` (manifest, repo and appstream checks) on a Flatpak host.
- Submit the manifest together with the desktop file, metainfo file and icons
  in a Flathub repository PR.

## Runtime notes

- Updates come from Flatpak. Napture detects `FLATPAK_ID` or `/.flatpak-info`
  and disables the in-app update check, download and install; the About page
  shows "Napture updates come from Flatpak."
- The wrapper starts `zypak-wrapper.sh /app/main/napture`; do not add
  `--no-sandbox`.
- File pickers and save dialogs use the portal (`GTK_USE_PORTAL=1`). Downloaded
  files and folders open through the Flatpak `xdg-open` helper (OpenURI portal).
  The camera uses the PipeWire camera backend and Camera portal
  (`WebRtcPipeWireCamera`); the microphone uses the PulseAudio socket.
