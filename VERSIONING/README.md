# Release names and icons

Major Napture releases get a display name and an icon. The version number stays
plain semver everywhere the code reads it (`package.json`, `versions.json`, the
updater, the installer and the git tag `v<version>`). The name is only a display
label.

## Add a version

Copy the version folder, rename it to the exact version string, then edit the two
files:

```
VERSIONING/
  1.0.0/
    name.json
    icon.png
```

`VERSIONING/1.0.0/name.json`:

```json
{"NAME": "Tomoya Okazaki"}
```

`VERSIONING/1.0.0/icon.png` is a PNG image. Use a transparent background; 512 x
512 works well. The icon replaces the Napture logo in the About section for that
version.

## Rules

- The folder name must be the exact version string, for example `1.0.0` or
  `1.0.0-beta`. There is no fuzzy matching.
- No folder for the current version means the normal Napture logo and the plain
  version, exactly as before.
- If the icon is missing or is not a valid PNG, the normal Napture logo stays and
  the release name still shows.
- If `name.json` is missing, empty, or has no `NAME`, only the plain version
  shows. The file has one field: `{"NAME": "..."}`.
- The full display name is `Napture <version> "<NAME>"`, for example
  `Napture 1.0.0 "Tomoya Okazaki"`.
- The name is untrusted display text and is always escaped as text, never as
  HTML.
- The GitHub release title uses `Napture <version> "<NAME>"` when the folder
  exists; otherwise it stays `Napture <version>`. The tag stays `v<version>`.
