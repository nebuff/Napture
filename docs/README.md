# Napture

Napture is a free, open source desktop web browser for Linux, Windows and macOS. It is built with Electron and Chromium. It aims to stay light on memory, protect your privacy and let you change the interface to suit your workflow.

To install a release, go to [napture.xyz](https://napture.xyz/) or the [latest release page](https://github.com/nebuff/Napture/releases/latest).

This folder holds the project documentation. This page is the starting point.

## Documentation

* [Contributing](CONTRIBUTING.md): set up the project, follow the code style and open a pull request.
* [Versioning](VERSIONING.md): version numbers, beta releases, version names and icons.
* [What Napture stores on disk](DISK_DATA.md): data files, cookies and what protects them.
* [Contributing guide at the repository root](../CONTRIBUTING.md): more detail on tests, UI work and reviews.
* [Design system](../napture/styles/DESIGN.md): visual tokens and shared components.
* [Website notes](../Site/README.md): the static site and how to preview it.
* [Security policy](../SECURITY.md): how to report a vulnerability.
* [Code of Conduct](../CODE_OF_CONDUCT.md): rules for project spaces.

## Main features

Napture includes:

* **Low memory use.** A memory manager and tab sleeper keep inactive tabs from using resources.
* **Reader mode.** Reader mode removes clutter and shows the main article in a clean layout.
* **Media playback.** Video and audio play in the browser with standard controls and picture in picture.
* **Dynamic theming.** The interface can take colors from the page and tint the browser to match.
* **Containers.** Containers keep cookies and site data apart for different parts of your browsing.
* **Media downloader.** Supported video and audio can be saved from the page.
* **Ad blocking and tracker protection.** Napture blocks ads and trackers with a built in filter engine.
* **Customization and extensions.** You can change the toolbar, panels and theme, and install extensions.

## How the app is built

Napture is an Electron app. The main process starts windows, tabs, menus and IPC. The preload script exposes a small bridge on `window.naptureAPI`. The renderer draws the browser interface. Internal pages such as Settings, History, Downloads and About load from `napture://` and are served by the protocol handler.

The UI uses one design system in `napture/styles/`. The data layer uses SQLite for history, sessions, settings and bookmarks.

## Project layout

```text
napture/                 Browser source
  main.js                Main process: windows, tabs, IPC and menus
  preload.js             Bridge exposed to the renderer and pages
  renderer/              Browser interface: tabs, toolbar, sidebar and panels
  pages/                 Scripts for internal pages such as Settings and About
  protocol-handler.js    napture:// pages and routes
  db/                    SQLite storage for history, settings and sync data
  styles/                Design system, tokens and themes
  src/                   Shared UI builders and theme constants
  newebx/                NeWebX engine assets and chrome CSS
  updater-*.js           Update download, install and session logic
  versioning.js          Release name and icon lookup
  i18n.js                User interface strings
scripts/                 Build, engine and release tools
tests/                   Jest tests for browser code, scripts and the site
  browser/               Main process, renderer and shared module tests
  scripts/               Release, version and build tool tests
  site/                  Website helper tests
Site/                    Static website source
VERSIONING/              Version display names and icons
WHATSNEW/                Release notes by version
docs/                    Project documentation
.github/workflows/       CI, release, build and site workflows
build.sh / build.bat     Local build helpers for Linux, macOS and Windows
versions.json            Napture and engine version metadata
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

`npm run verify:engine` checks that the Electron pin, the lockfile, the installed Electron binary and both `versions.json` files agree. If it fails, run `npm ci` again instead of editing version files.

### Run the browser

```bash
npm start
```

A development build uses the app name `napture-dev` and a separate data folder. It does not touch the profile of an installed copy of Napture.

To preview the website locally:

```bash
npm run site
```

Then open `http://127.0.0.1:8000/`. You can pass another port with `npm run site -- 9000`.

### Build packages

CI and the release workflow build installers. Use local packaging only when you need to test it:

```bash
./build.sh --dir
```

On Windows, run:

```bat
build.bat --dir
```

This makes an unpacked build in `dist/` without compression. For platform packages, use `./build.sh --linux`, `./build.sh --win` or `./build.sh --mac`. Run `./build.sh --help` for all options.

## Run tests

The full test suite uses Jest:

```bash
npm test
```

Run one test file while you work:

```bash
npx jest tests/browser/memory-manager.test.js
```

The suite covers browser code in `tests/browser/`, release and version tooling in `tests/scripts/`, and website helpers in `tests/site/`. Before you open a pull request, run `npm run verify:engine` and `npm test`. See [Contributing](CONTRIBUTING.md) for the full check list.
