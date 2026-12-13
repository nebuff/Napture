# Contributing to Napture

Thanks for helping build Napture. This guide covers everything you need to get the browser running, make a change that fits the codebase, and get it merged.

By contributing you agree that your work is licensed under the project's [MIT License](LICENSE) and that you will follow our Code of Conduct.

**Contents:** Ways to contribute · Before you start · Development setup · Running Napture · Project layout · How to make a change · Coding conventions · UI and design system · Tests · Security rules · Commits and pull requests · Releases · Reporting bugs and requesting features · Code of Conduct

## Ways to contribute

You do not need to write browser engine code to help. Good contributions include:

- **Bug reports** with reproduction steps, OS, Napture version and logs.
- **Fixes** for reproducible bugs, especially platform-specific ones (Linux Wayland, Windows ARM, macOS Intel).
- **Tests** for behaviour that currently isn't covered.
- **Accessibility and design work** that follows the design system.
- **Documentation** fixes in `README.md`, `napture/styles/DESIGN.md` or this file.
- **Translations** for the strings in `napture/i18n.js`.

If you plan a large feature, open an issue first so we can agree on the approach before you spend time on it. Small fixes can go straight to a pull request.

## Before you start

| Requirement | Notes |
| --- | --- |
| **Node.js 22** | CI runs on Node 22. Node 18+ is supported by the scripts, but match CI when you can. |
| **npm** | The project uses npm with the committed `package-lock.json`. Do not switch to yarn or pnpm. |
| **Git** | Fork and branch from `main`. |
| **A desktop session** | Napture is an Electron app; it needs a graphical session (or X11 forwarding) to open windows. |
| **Platform build tools** | For packaging only: `rpm` on Linux for `.rpm` targets, Xcode command line tools on macOS. Not needed for development or tests. |

## Development setup

1. Fork [nebuff/Napture](https://github.com/nebuff/Napture) and clone your fork:

```bash
git clone https://github.com/<your-username>/Napture.git
cd Napture
```

2. Install dependencies exactly as CI does:

```bash
npm ci --no-audit --no-fund
```

`legacy-peer-deps=true` is set in `.npmrc`, so `npm ci` and `npm install` resolve the same way. Do not remove it: `@ghostery/adblocker-electron` declares a peer range that the pinned Electron prerelease cannot satisfy.

3. Confirm the pinned engine is consistent before you change anything:

```bash
npm run verify:engine
```

This must print `[OK] Electron … / Chromium … matches the lockfile …`. If it fails, your `node_modules` does not match the lockfile — rerun `npm ci` rather than editing version files by hand.

## Running Napture

```bash
npm start
```

In development Napture isolates itself: it renames the app to `napture-dev` and uses a separate `napture-dev` user-data directory, so it will not clobber or quit a Napture you already have installed. Dev settings and sessions therefore live apart from a release install's data.

| Command | Purpose |
| --- | --- |
| `npm start` | Launch the browser from source. |
| `npm run site` | Serve the static `Site/` folder at http://127.0.0.1:8000/ for local preview. |
| `npm test` | Run the full Jest suite. |
| `npm run verify:engine` | Check Electron/Chromium pins against the lockfile and both `versions.json` files. |
| `./build.sh --dir` (`build.bat --dir` on Windows) | Fast unpacked build into `dist/`, no compression. |
| `./build.sh --test` | Run the test suite through the build helper. |
| `./build.sh --linux` / `--win` / `--mac` | Package for one platform. |
| `npm run update-engine -- --stable` | Update Electron and sync `versions.json`. |

Packaging is **not** part of a normal contribution. CI and the release workflow build the installers; you only need `--dir` if you are checking packaging itself.

### Dev console

`npm start` attaches a small command console to the terminal for unpackaged builds. It forces browser states that are otherwise slow or awkward to reproduce:

```text
?                                  Show every command group
? update                           Show one group (also update:?)
update:start:0.24.6                Pretend that version is available; every window checks now
update:install                     Run the simulated installer (nothing is downloaded or changed)
update:clear                       Drop the fake update
popup:open:microphoneAsk           Open the microphone permission prompt (also cameraAsk,
                                   cameraAndMicrophoneAsk, notificationsAsk, locationAsk, clipboardAsk,
                                   bluetoothAsk, encryptedMediaAsk, nfcAsk)
popup:close                        Dismiss the open prompt
layoutBounds:true|false|toggle     Outline the header, sidebar, page viewport and activity cards
widget:multiMedia:playing:true     Force the media widget into playing (or :pause:true, :stop:true)
widget:update:show:true|false      Show or hide the update card
widget:defaultBrowser:show:true|false
status                             Show the active overrides
clear                              Turn every override off
```

With a fake update armed, Settings → About → Check for updates behaves like a real check, including release notes and the install button.

## Project layout

```
napture/
  main.js                 Electron main process: windows, WebContentsView tabs, IPC, menus
  external-protocols.js   Links for other applications (riotclient://, steam://, ...) handed to the OS
  preload.js              Context-isolated bridge exposed as window.naptureAPI
  renderer/               Browser chrome UI (index.html, renderer.js, bookmarks.js, omnibar)
  renderer/style.css      Chrome styles
  styles/                 Design system: design-system.css, design-tokens.js, themes.css, DESIGN.md
  src/                    Shared UI builders, theme constants and telemetry
  db/                     History and sync storage (better-sqlite3)
  newebx/                 NeWebX engine assets and chrome CSS
  i18n.js                 User-facing strings
  updater-*.js            Update download, install and session handling
  memory-manager.js       Tab memory pressure and hibernation ranking
  tab-sleeper.js          Tab archive/sleep lifecycle
  protocol-handler.js     napture:// pages (settings, history, downloads, bookmarks)
  shared-utils.js         Cross-process helpers (URL unwrapping, guards)
  dev-console.js          Terminal dev commands (development builds only)
  main/dev-console.js     Wires those commands to windows, prompts and the updater
scripts/                  Engine verification, packaging and release automation
tests/
  browser/                Jest suites for main process, renderer and shared modules
  scripts/                Jest suites for release/build tooling
.github/workflows/        CI (tests, build, release draft, Electron update)
```

## How to make a change

1. **Branch from `main`** with a short, descriptive name:

```bash
git checkout -b fix/omnibar-focus-loss
git checkout -b feat/vertical-tabs
```

2. **Keep the change focused.** One logical change per pull request. Unrelated cleanups, formatting churn or dependency bumps belong in their own PR.

3. **Add or update tests** for the behaviour you changed.

4. **Run the checks that CI runs** before pushing:

```bash
npm run verify:engine
npm test
```

5. **Update docs** when behaviour, configuration or UI surfaces change. In particular, a new shared UI component must be added to `napture/styles/DESIGN.md` in the same change.

## Coding conventions

Match the existing code rather than introducing a new style:

- **CommonJS**, not ESM. Use `require(...)` / `module.exports` in main-process and shared modules; browser-side scripts are IIFEs with `'use strict'`.
- **2-space indentation**, **single quotes**, **semicolons**, and trailing commas where the codebase already uses them.
- **Node built-ins first**, then project modules, then third-party modules.
- **Comment the why.** Existing files explain decisions (why a guard exists, why a workaround is needed); follow that pattern and keep comments up to date.
- **No new runtime dependencies** without discussing it in an issue first. The project favours small dependency-free helpers, and several modules (`release-notes.js`, `version-plan.js`) are deliberately pure and testable.
- **Never change versions by hand.** Electron and Chromium versions live in `package.json`, `package-lock.json`, `versions.json` and `napture/versions.json` and must agree; `npm run verify:engine` enforces this.

### Main process vs renderer

- Anything touching Electron APIs (`app`, `BrowserWindow`, `WebContentsView`, `session`, `ipcMain`) belongs in the main process.
- Renderer and tab content get only what `preload.js` exposes on `window.naptureAPI`. Do not enable `nodeIntegration`, and keep `contextIsolation`, `sandbox` and the existing `webPreferences` intact.
- Cross-process messages go through the existing IPC channels; if you add one, validate its payload in the main process before acting on it.

## UI and design system

Every visual surface is built from the design system. Read [`napture/styles/DESIGN.md`](napture/styles/DESIGN.md) before writing UI.

1. **No raw values.** Never write a raw colour, radius, shadow, duration or z-index. Use the `--nb-*` tokens.
2. **Do not restyle existing components.** Compose `.nb-btn`, `.nb-list-item`, `.nb-menu` and friends instead of creating a variant in page-scoped CSS.
3. **New shared components** go in `napture/styles/design-system.css` under the matching section, are named `nb-<component>`, are mirrored in `design-tokens.js` if the main process needs the value, and are documented in `DESIGN.md` in the same change.
4. **Accessibility is required.** Icon-only buttons need `aria-label`, menus use `role="menu"`/`role="menuitem"`, dialogs use `role="dialog"` with `aria-modal="true"`, selection uses `aria-selected`, focus outlines stay, and hit targets are at least `--nb-control-sm` (28px).
5. **Honour `prefers-reduced-motion`** (the system does this for you — do not bypass it with ad-hoc animations).

`tests/browser/design-system.test.js` enforces CSS/JS token parity, component coverage and that generated pages load the system. It will fail if you skip the steps above.

## Tests

The suite is Jest with `jsdom`, covering `tests/browser/*.test.js` (main-process logic, renderer behaviour, shared modules, updater, memory manager, protocols, i18n, design system) and `tests/scripts/*.test.js` (release/version planning, engine verification, CI workflow expectations).

Run everything:

```bash
npm test
```

Run one file while iterating:

```bash
npx jest tests/browser/memory-manager.test.js
```

Run the updater suite the way the cross-platform CI job does:

```bash
npx jest tests/browser/updater-core.test.js tests/browser/updater.test.js \
  tests/browser/updater-ui.test.js tests/browser/updater-data-safety.test.js \
  tests/browser/updater-manual-download.test.js tests/browser/update-download.test.js \
  tests/browser/update-install.test.js tests/browser/update-session.test.js
```

Writing tests:

- Prefer extracting pure logic into a module that the test can `require` without Electron, exactly as `memory-manager.js`, `version-plan.js` and `shared-utils.js` are tested.
- For renderer work, boot the real controller with `tests/browser/helpers/renderer-fixture.js`. It loads the actual `napture/renderer/index.html` body and a `window.naptureAPI` mock, so tests see the same DOM ids and bridge the app uses at runtime. Use its helpers (`setRendererSetting`, `sendShortcutAction`, `sendTabContextMenuAction`, `sendTabSlept`) to exercise the real IPC paths instead of mutating internals.
- Never weaken or delete an assertion to make a PR green. If a test encodes behaviour you believe is wrong, explain that in the PR.

CI (`tests.yml`) runs the full suite on every push and pull request, plus the updater suite on Windows and macOS. A pull request is not ready to merge while any of those jobs is red.

## Security rules

Napture is a browser, so security-sensitive changes get extra review. Please do not:

- expose Node APIs or raw IPC handles to page content, the renderer or preload beyond what already exists;
- disable `contextIsolation`, `sandbox`, web security or CSP headers to make a feature work;
- add telemetry that is on by default or that sends more than the existing privacy-respecting client does;
- follow navigation or redirect targets without the existing URL guards in `shared-utils.js`.

If you believe you have found a security vulnerability, **do not open a public issue**. Report it privately to the maintainers through GitHub's security advisory feature on the repository so it can be fixed before disclosure.

## Commits and pull requests

### Commits

- Write messages in the imperative mood and describe **why** the change was made. Existing history uses both short subjects (`Fix infinite refreshing bug`) and merged PRs; either is fine.
- Keep commits buildable. Separate mechanical changes (renames, formatting) from behaviour changes when practical.

### Pull requests

1. Fill in the template: what changed, why, how you tested it, and screenshots or a short recording for visible UI changes.
2. Link the issue it closes (`Closes #123`).
3. Confirm in the description that `npm run verify:engine` and `npm test` pass locally.
4. Expect review comments. Address them with new commits rather than force-push over review history while a review is in progress.
5. CI must be green and at least one maintainer must approve before merge.

Maintainers squash or merge at their discretion, your branch need not be perfectly tidy.

## Reporting bugs and requesting features

A useful bug report includes:

- Napture version (Settings → About, or `versions.json`) and channel (stable/beta).
- Operating system and version, plus desktop environment on Linux (X11 or Wayland) and architecture (x64/arm64).
- Clear steps to reproduce, expected behaviour and what actually happened.
- Console output from the main process if you can capture it, and whether the bug also happens with extensions and ad blocking disabled.
- For UI bugs, a screenshot or recording.

For feature requests, describe the user problem first, then the proposed behaviour. Note which platforms it affects and whether it needs a new dependency.

Please search existing issues before opening a new one.

## Code of Conduct

Be respectful and constructive. Harassment, personal attacks, discriminatory language and deliberate disruption are not welcome in issues, pull requests, discussions or any project space. Maintainers may edit or remove content and may block contributors who ignore this.

To report a conduct problem, contact nebuff privately (see the repository's maintainer contact in `package.json`). Reports are handled confidentially.
