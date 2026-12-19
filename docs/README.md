# Napture

Napture is a free, open source desktop web browser for Linux, Windows and macOS. It uses Electron and Chromium. It aims to use little memory, protect your privacy and let you change the interface to suit your workflow.

To install a release, go to [napture.xyz](https://napture.xyz/) or the [latest release page](https://github.com/nebuff/Napture/releases/latest).

This folder holds the project docs. This page is the starting point.

## Documentation

* [Contributing](CONTRIBUTING.md): set up the project, follow the code style and open a pull request.
* [Versioning](VERSIONING.md): version numbers, beta releases, version names and icons.
* [What Napture stores on disk](DISK_DATA.md): data files and cookies.
* [Contributing guide at the repository root](../CONTRIBUTING.md): more detail on tests, UI work and reviews.
* [Design system guide](../napture/styles/DESIGN.md): colors, sizes and shared UI parts.
* [Security policy](../SECURITY.md): how to report a security problem.
* [Code of Conduct](../CODE_OF_CONDUCT.md): rules for project spaces.

## Main features

* **Low memory use.** A tab sleeper stops inactive tabs from using resources.
* **Reader mode.** Shows the main article in a clean layout.
* **Media playback.** Video and audio play with standard controls and picture in picture.
* **Dynamic theming.** The interface can take colors from the page and tint the browser to match.
* **Containers.** Keep cookies and site data apart for different parts of your browsing.
* **Media downloader.** Save supported video and audio from the page.
* **Ad and tracker blocking.** A built in filter engine blocks ads and trackers.
* **Extensions.** Change the toolbar, panels and theme, and install extensions.

## Project layout

```text
napture/       Browser source
scripts/       Build, engine and release tools
tests/         Jest tests
docs/          Project docs
VERSIONING/    Version names and icons
WHATSNEW/      Release notes by version
build.sh       Local build helper for Linux and macOS
build.bat      Local build helper for Windows
versions.json  Napture and engine version data
```

## Build and run locally

### Requirements

* Node.js 22 to match CI. The scripts also support Node.js 18 or newer.
* npm with the committed `package-lock.json`. Do not switch to yarn or pnpm.
* Git.
* A desktop session. Electron needs a display to open windows.
* Platform build tools only for packaging. For example, `rpm` on Linux and Xcode command line tools on macOS.

### Setup

```bash
git clone https://github.com/nebuff/Napture.git
cd Napture
npm ci --no-audit --no-fund
npm run verify:engine
```

`npm run verify:engine` checks that the Electron version, the lockfile and the version files agree. If it fails, run `npm ci` again instead of editing version files.

### Run the browser

```bash
npm start
```

A development build uses the app name `napture-dev` and a separate data folder. It does not touch the profile of an installed copy of Napture.

### Build packages

CI and the release workflow build installers. Use local packaging only when you need to test it:

```bash
./build.sh --dir
```

On Windows, run:

```bash
build.bat --dir
```

This makes an unpacked build in `dist/` without compression. For platform packages, use `./build.sh --linux`, `./build.sh --win` or `./build.sh --mac`. Run `./build.sh --help` for all options.

## Run tests

The test suite uses Jest:

```bash
npm test
```

Run one test file while you work:

```bash
npx jest tests/browser/memory-manager.test.js
```

Before you open a pull request, run `npm run verify:engine` and `npm test`. See [Contributing](CONTRIBUTING.md) for the full check list.
