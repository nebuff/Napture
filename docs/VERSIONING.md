# Versioning in Napture

Napture uses semantic version numbers. This page explains version numbers, beta releases, version files, and version names and icons.

A version name or icon never changes the version number.

## Version numbers

A version has the form `MAJOR.MINOR.PATCH`, for example `2.4.0`.

* `MAJOR` changes for large or breaking changes.
* `MINOR` changes for new features that keep existing behavior.
* `PATCH` changes for fixes and small updates.

Each part is a number, so version `2.10.0` is newer than `2.9.0`. A plain version is newer than a prerelease with the same core number, so `2.4.0` is newer than `2.4.0-beta.1`.

Napture has two release channels:

* The stable channel uses plain versions such as `2.4.0`.
* The beta channel uses prerelease versions such as `2.4.0-beta` or `2.4.0-beta.1`.

## Beta versions

A beta version has the same `MAJOR.MINOR.PATCH` core as a stable version and adds a prerelease suffix. Napture accepts `-beta` and `-beta.<number>`, for example `2.4.1-beta` or `2.4.1-beta.2`.

A beta must be newer than the latest stable release. The stable channel only offers stable releases. The beta channel can also offer beta releases. Napture only offers an update that is newer than your current version.

A beta release is marked as a prerelease on GitHub.

## Version files

Do not edit these files by hand for a release. The release scripts write them together.

* `package.json`: the `version` field.
* `package-lock.json`: keeps the same version in its version fields.
* `versions.json` and `napture/versions.json`: the Napture version and engine data. Both files must match.
* `WHATSNEW/`: release notes for each version.
* `VERSIONING/`: display names and icons. This folder does not hold the version number.

The Git tag is `v` plus the version, for example `v2.4.0` or `v2.4.0-beta.1`. Tags are never reused.

## Version names and icons

A major version can have a display name and an icon. These are labels only. The version number stays plain in package files, the installer and the Git tag.

Put each name and icon in a folder named after the version that starts it:

```text
VERSIONING/
  2.4.0/
    name.json
    icon.png
```

The folder name is a plain version with no leading `v`. A folder can hold `name.json`, `icon.png`, both or neither.

`name.json` has one field:

```json
{
  "NAME": "<display name>"
}
```

The name shows in the About views and in the release title, for example `Napture 2.4.0 "<display name>"`.

`icon.png` is a PNG image. A 512 by 512 image with a clear background works well. The icon replaces the Napture logo in the About views. It does not replace the installer or desktop icon.

### How a name or icon is chosen

Napture first looks for a folder with the same name as the running version. If none exists, it uses the highest folder in the same major version at or below the running version.

One folder names all later versions in its major line until another folder starts a new name. For example, with only `VERSIONING/2.4.0/`, versions `2.4.0`, `2.5.0` and `2.9.0` use the same name and icon. A `3.x` folder does not apply to a `2.x` version, and a higher version folder never applies to a lower version.

If no folder matches, or if the name or icon is missing or not valid, Napture shows the plain version and the normal Napture logo.
