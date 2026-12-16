# Release names and icons

Major version lines get a display name and an icon. The version number stays
plain semver everywhere the code reads it (`package.json`, `versions.json`, the
updater, the installer and the git tag `v<version>`). The name is only a display
label.

## Add a version

Create a folder named after the version that starts the name, then add the two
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

- The exact version folder comes first, for example `VERSIONING/1.0.0` for
  version `1.0.0`.
- If there is no exact folder, the highest folder in the same major version at
  or below the current version applies. One folder names the rest of its major
  line: with only `VERSIONING/1.0.0`, both `1.0.1` and `1.1.0` use
  `Tomoya Okazaki` and its icon.
- A later folder takes over from its own version. A `VERSIONING/1.2.0` folder
  applies to `1.2.0` and `1.2.1`, while `1.1.0` keeps the `1.0.0` name.
- A folder from another major version or from a higher version never applies.
  With no folder for its major version at or below the current version (for
  example any `0.x.x` version), the app shows the plain version and the normal
  Napture logo, exactly as before.
- Prerelease suffixes count as their base version, so `1.0.0-beta` uses the
  `1.0.0` folder when no exact `1.0.0-beta` folder exists.
- If the icon is missing or is not a valid PNG, the normal Napture logo stays and
  the release name still shows.
- If `name.json` is missing, empty, or has no `NAME`, only the plain version
  shows. The file has one field: `{"NAME": "..."}`.
- The full display name is `Napture <version> "<NAME>"`, for example
  `Napture 1.0.0 "Tomoya Okazaki"`.
- The name is untrusted display text and is always escaped as text, never as
  HTML.
- The GitHub release title and the website use `Napture <version> "<NAME>"`
  with the same lookup; otherwise they show the plain version. The tag stays
  `v<version>`.
