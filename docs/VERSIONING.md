# Versioning in Napture

Napture uses semantic version numbers. This page explains version numbers, beta releases, where version files live, and how display names and icons work. The display name and icon never change the version number.

## Version numbers

A version has the form `MAJOR.MINOR.PATCH`, for example `2.4.0`.

* `MAJOR` changes for large or breaking changes. All versions with the same first number belong to the same major version line.
* `MINOR` changes for new features that keep existing behavior.
* `PATCH` changes for fixes and small updates.

Each part is a number. Compare each part as a number, not as text. For example, version `2.10.0` is newer than `2.9.0`. A plain version is newer than a prerelease with the same core number, so `2.4.0` is newer than `2.4.0-beta.1`.

Napture has two release channels:

* The stable channel uses plain versions such as `2.4.0`.
* The beta channel uses prerelease versions such as `2.4.0-beta` or `2.4.0-beta.1`.

## Beta and prerelease versions

A beta version has the same `MAJOR.MINOR.PATCH` core as a stable version and adds a prerelease suffix. The suffix starts with a hyphen. Napture accepts `-beta` and `-beta.<number>`, for example `2.4.1-beta` or `2.4.1-beta.2`.

A beta must be newer than the latest stable release. It cannot reuse the exact number of a stable release that already shipped. Package managers and the updater must see the beta and stable builds as different versions. On Linux, `.deb` and `.rpm` metadata writes the hyphen as a tilde, so `2.4.1-beta.2` becomes `2.4.1~beta.2` and sorts below `2.4.1`.

The stable update channel only offers stable releases. The beta update channel can also offer prereleases. The updater only offers a release that is newer than the running version.

The release workflow asks for a core version and a beta toggle. It builds the full version and the Git tag from those two values. For example, core `2.4.1` with beta clear gives version `2.4.1` and tag `v2.4.1`. Core `2.4.1` with beta ticked gives version `2.4.1-beta` and tag `v2.4.1-beta`. A beta release is marked as a prerelease on GitHub. The local `scripts/publish/version.sh` script uses the same version rules.

## Where version files live

Do not edit these files by hand for a release. The release scripts write them together.

* `package.json`: the `version` field. electron-builder and the built app read this value.
* `package-lock.json`: the lockfile keeps the same version in its version fields.
* `versions.json`: the Napture version and engine metadata, including `electronVersion` and `chromiumVersion`.
* `napture/versions.json`: the copy the app reads. It must match the root `versions.json`.
* `scripts/publish/state.json`: the planned release version, channel and tag. The publish scripts read this file.
* `VERSIONING/`: display names and icons. This folder does not hold the version number.

The release scripts are `scripts/publish/prepare-release.js` for the GitHub Actions workflow and `scripts/publish/version.sh` for a local release. `npm run verify:engine` checks that the Electron pin, lockfile, installed Electron binary and both `versions.json` files agree.

The Git tag is `v` plus the version. A stable release uses a tag such as `v2.4.0`. A beta uses a tag such as `v2.4.0-beta.1`. Tags are never reused.

Release notes are separate from version files. They live in `WHATSNEW/<version>/NEW.md`.

## Version names and icons in VERSIONING/

Major versions can have a display name and an icon. These are display labels only. The version number stays plain everywhere the app reads it, including `package.json`, `versions.json`, the updater, the installer and the Git tag.

Each name and icon lives in a folder named after the version that starts it:

```text
VERSIONING/
  2.4.0/
    name.json
    icon.png
```

The folder name must be a plain version, with no leading `v`. The folder can hold `name.json`, `icon.png`, both or neither.

### name.json

`name.json` holds one field:

```json
{
  "NAME": "<display name>"
}
```

`NAME` is a string. Napture trims extra space from it. If the file is missing, empty, not valid JSON, or has no string `NAME`, no name applies.

The name is text for display only. It does not change the version number, package file names, tags, installer names or update checks. Release titles show it inside double quotes, for example `Napture 2.4.0 "<display name>"`. When a name applies, other surfaces also use the display name. Napture treats the value as plain text and escapes it before it puts it in a page.

### icon.png

`icon.png` is a PNG image. Use a valid PNG with a width and height above zero. A transparent background and a 512 by 512 image work well.

The version icon replaces the normal Napture logo in the About views of the app. It is a display icon. It does not replace the installer icon or the desktop icon. If the file is missing or not a valid PNG, the normal Napture logo stays.

## How lookup works

Napture looks up the running version in `VERSIONING/` in two steps:

1. **Exact folder first.** If a folder has the same name as the running version, Napture uses it. For example, version `2.4.0-beta` uses `VERSIONING/2.4.0-beta` when that folder exists.
2. **Same major line fallback.** If there is no exact folder, Napture reads the running version as a semantic version. It looks at folders in the same major version with a base version at or below the running base version. It picks the highest base version among them.

A prerelease suffix counts as its base version during the fallback. For example, `2.4.0-beta.1` has base version `2.4.0`. If both `2.4.0` and `2.4.0-beta` exist and there is no exact folder for `2.4.0-beta.1`, the plain `2.4.0` folder wins because a plain version ranks above a prerelease of the same base version.

The fallback ignores folder names that are not full semantic versions. It also ignores a leading `v`, a two part version and path separators. Use folder names such as `2.4.0` or `2.4.0-beta` only.

If no folder matches, no name or icon applies.

## Inheritance across a major version line

The first number is the major version line. One folder names all later versions in its major line until another folder starts a new name. This is how inheritance works:

* With only `VERSIONING/2.4.0/`, versions `2.4.0`, `2.4.1`, `2.5.0` and `2.9.0` all use its name and icon.
* `VERSIONING/3.0.0/` does not apply to any `2.x` version. A `2.x` folder does not apply to any `3.x` version.
* A folder with a higher version never applies to a lower version. Version `2.3.9` does not use `VERSIONING/2.4.0/`.
* If you add `VERSIONING/2.6.0/` later, `2.6.0` and versions after it in the `2.x` line use the new name. Version `2.5.9` keeps the `2.4.0` name.
* The exact folder still wins. Version `2.4.0` uses `VERSIONING/2.4.0/` even if other folders exist.

A major version line does not inherit from another major line. If a version has no matching folder in its own major line at or below its base version, no name or icon applies.

## Plain version and normal logo

The name and icon come from the same matched folder, but Napture checks them separately:

* **No folder matches:** Napture shows the plain version and the normal Napture logo.
* **Name missing or invalid:** Only the plain version shows. A valid `icon.png` in the matched folder can still replace the normal logo.
* **Icon missing or invalid:** The name still shows, and the normal Napture logo stays.
* **Name and icon both invalid or missing:** Napture shows the plain version and the normal Napture logo.

A folder from another major version or a higher version does not count as a match. With no match, the app keeps its normal logo and shows the version as plain text. GitHub release titles and the website show `Napture <version>` when no name applies.

## Where the name appears

Napture uses the lookup for the app About views and for the GitHub release title. Packaged builds and update bundles include the `VERSIONING` folder, so the app lookup works without a network connection.

The website reads the name from each release title and inherits a name from an earlier named release in the same major line when a release title has no name of its own. If no name applies, the website shows the plain version. The Git tag always stays plain, for example `v2.4.0`.
