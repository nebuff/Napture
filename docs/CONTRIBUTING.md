# Contributing to Napture

Thank you for helping Napture. This guide covers setup, code style, branch and commit rules, checks and pull request steps. The [contributor guide at the repository root](../CONTRIBUTING.md) has more detail on UI work, tests and reviews.

By contributing, you agree that your work uses the [MIT License](../LICENSE) and that you follow the [Code of Conduct](../CODE_OF_CONDUCT.md).

## Before you start

* Use Node.js 22 to match CI. npm is the only supported package manager.
* Fork [nebuff/Napture](https://github.com/nebuff/Napture) and clone your fork.
* Branch from `main`.
* Open an issue first for a large feature. Small fixes can go straight to a pull request.
* Keep one logical change in each pull request.
* Do not report security problems in public. Follow the [Security Policy](../SECURITY.md) instead.

## Set up the project

```bash
git clone https://github.com/<your-username>/Napture.git
cd Napture
npm ci --no-audit --no-fund
npm run verify:engine
npm start
```

`npm ci` uses the committed lockfile and the settings in `.npmrc`. Do not switch to yarn or pnpm. `npm run verify:engine` must print an `[OK]` line. If it fails, run `npm ci` again. Do not edit version files to fix it.

The first `npm start` opens Napture from source. Development builds use the app name `napture-dev` and a separate data folder, so they do not touch an installed copy of Napture.

## Code style

Follow the code around you instead of adding a new style.

* Use CommonJS in the main process and shared modules. Use `require` and `module.exports`.
* Use an IIFE with `'use strict'` for browser scripts.
* Use 2 space indentation, single quotes and semicolons.
* Add trailing commas where the code around you uses them.
* List Node built ins first, then project modules, then third party modules.
* Write comments that explain why. Keep them current when you change the code.
* Do not add a runtime dependency without an issue and agreement first.
* Never edit Electron or Chromium versions by hand. `npm run verify:engine` checks the pins.

### Main process and renderer

* Put Electron APIs in the main process. This includes `app`, `BrowserWindow`, `WebContentsView`, `session` and `ipcMain`.
* Give the renderer and pages only what `preload.js` exposes on `window.naptureAPI`.
* Keep `contextIsolation`, `sandbox` and the current `webPreferences` in place. Do not enable `nodeIntegration`.
* Validate IPC payloads in the main process before you act on them.
* Do not add code that sends browsing data to a remote server.

### UI work

Read the [Design System](../napture/styles/DESIGN.md) before you change the UI.

* Use the `--nb-*` tokens. Do not write raw colors, radii, shadows, durations or z indexes.
* Compose existing components such as `.nb-btn`, `.nb-list-item` and `.nb-menu`. Do not restyle them in page CSS.
* Put new shared components in `napture/styles/design-system.css`. Name them `nb-<component>`. Add them to `DESIGN.md` in the same change.
* Add `aria-label` to icon buttons. Use proper menu and dialog roles. Keep focus outlines and hit targets.
* Respect `prefers-reduced-motion`.

`tests/browser/design-system.test.js` checks token parity, component coverage and page loading. Run it when you change the design system.

## Branch and commit rules

### Branches

Start each branch from `main`. Use a short name that says what the branch does. A prefix helps:

* `fix/` for a bug fix.
* `feat/` for a feature.
* `docs/` for documentation.

Keep unrelated changes in their own branch and pull request. Do not mix formatting, dependency bumps or cleanup with a behavior change unless the change needs it.

### Commits

* Write the subject in the imperative mood. Describe why the change is needed.
* Keep each commit buildable when you can.
* Separate mechanical changes such as renames or formatting from behavior changes.
* Keep public messages plain. Do not include keys, tokens or private security details in a commit, branch or pull request.
* Do not force push over review history while a review is in progress. Add new commits to answer review comments.

## Run checks before you open a pull request

Run these commands from the repository root:

```bash
npm run verify:engine
npm test
```

`npm run verify:engine` checks the Electron and Chromium pins against the lockfile and both `versions.json` files. `npm test` runs the full Jest suite.

For a faster loop, run one test file:

```bash
npx jest tests/browser/memory-manager.test.js
```

Run the relevant tests for your change. Add or update tests when you change behavior. Never weaken or remove an assertion to make a test pass. If you think a test is wrong, explain why in the pull request.

If you change packaging, also check an unpacked build:

```bash
./build.sh --dir
```

On Windows, run `build.bat --dir`.

CI runs the full suite on every push and pull request. It also runs the updater tests on Windows and macOS. Wait for all checks to pass before you ask for review.

## Open a pull request

1. Push your branch to your fork.
2. Open a pull request against `main` on [nebuff/Napture](https://github.com/nebuff/Napture).
3. Give it a clear, plain title.
4. Fill in the body with what changed, why it changed and how you tested it. Do not include keys, tokens or private security details.
5. Add a screenshot or a short recording for visible UI changes.
6. Link the issue it closes, for example `Closes #123`.
7. State that `npm run verify:engine` and `npm test` passed.

Keep the pull request focused. A maintainer reviews it after CI passes. Address comments with new commits. A maintainer merges it when the review is complete, CI is green and at least one maintainer approves.

## Report bugs and request features

A useful bug report includes:

* The Napture version and channel. You can find the version in Settings, then About, or in `versions.json`.
* Your operating system, desktop environment on Linux and CPU architecture.
* Steps to reproduce the bug.
* What you expected and what happened instead.
* Console output if you can capture it.
* A screenshot or recording for a visual bug.

For a feature request, describe the problem first. Then describe the behavior you want. Search existing issues before you open a new one.

For a security problem, do not open a public issue or pull request. Use the private steps in the [Security Policy](../SECURITY.md).
