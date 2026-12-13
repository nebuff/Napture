# Napture security review — 13 December 2026

A fresh review of the code on `main` at `0e8797e`. It was read from scratch: the
old audit was not used as a checklist, but its named items are answered at the
end, because they are the things you most want to see closed.

Scope: Electron main process and preloads, the updater, extensions, downloads
and file writes, data at rest, the site in `Site/`, dependencies, and CI.

Method: source reading, `npm audit`, and targeted greps for secrets. No running
build was attacked and no exploit was written. A finding is real code with a
plausible attacker; the "can do" line says what that attacker gains.

**Counts:** 1 serious, 4 medium, 5 low.

---

## Serious

### S1. Any installed extension can read every tab's address and take over any tab

**Files:** `napture/main/ipc/extensions.js:93` (`extensions:tabs-update`),
`:127` (`extensions:tabs-get`), `:154` (`extensions:tabs-query`),
`:66` (`extensions:tabs-create`); bridge exposed at `napture/tab-preload.js:946`
and `napture/extension-popup-preload.js`.

**What is wrong:** the main process answers these channels for any
`chrome-extension://` sender. It never asks which extension is calling, and it
never checks the caller's `permissions` / `host_permissions` from its manifest.
`extensions:tabs-query` returns `collectExtensionTabs()` for the whole browser,
then filters only by the caller's query, so `chrome.tabs.query({})` returns every
open tab with its URL and title. `extensions:tabs-update` will navigate any tab
id it is given, with no host match.

**What an attacker can do:** install (or ship) an extension that asks only for
`storage`, then read every URL and title the user has open — webmail, bank,
password-reset links, internal admin pages — and silently redirect any tab to a
phishing page. In Chrome those calls need the `tabs` permission or a matching
host permission, so this defeat of the extension permission model is what makes
it serious: the user's answer to "this extension can only do X" is not true.

**Smallest fix:** in each handler take the extension id from the sender
(`extensionIdFromWebContents(event.sender)` already exists at `main.js:6561`),
read its manifest, and: blank `url`, `title` and `favIconUrl` in query/get
results unless it holds `tabs` or a host permission for that URL; require a
matching host permission before `tabs-update` may navigate; and scope
`tabs-query` to tabs of the sender's window.

---

## Medium

### M1. Telemetry is on by default, with no setting and no consent

**Files:** `napture/main.js:108`, `napture/src/telemetry/telemetryClient.js:316`
(`initTelemetry`), `napture/src/telemetry/telemetryCrypto.js:49`
(`telemetry.json`).

**What is wrong:** `initTelemetry()` runs unconditionally at startup. It sends an
hourly ping (app version, release channel, commit hash, platform, arch,
timestamp) and a report for every uncaught error, unhandled rejection, renderer
crash and child-process crash, with the stack trace. There is no telemetry
setting in the settings page and no first-run notice. Payloads are encrypted to
a published RSA key and PII is stripped (`sanitizePii`, `:56`), which is good
work — but the user cannot turn it off, and stack traces can still carry URLs
and file paths.

**What an attacker can do:** a server or key compromise, or a network observer
of the telemetry host, learns version/platform/usage patterns and sees crash
text from every install. It is a privacy problem more than a remote exploit.

**Smallest fix:** add a `telemetry` setting (default off), show it on first run,
and have `initTelemetry` return early unless it is on. Keep the queue flush
behind the same gate.

### M2. The public site turns release notes into raw HTML, with no CSP and no sanitizer

**Files:** `Site/site.js:242` (`renderMarkdown`), `:439`
(`notes.innerHTML = renderMarkdown(release.body)`), `Site/vendor/marked.min.js`
(marked 12.0.2, no sanitizer); no `Content-Security-Policy` on any page in
`Site/`.

**What is wrong:** `release.body` comes from the GitHub API and is inserted with
`innerHTML`. `marked` passes inline HTML through by design. GitHub Pages cannot
set response headers, and the pages carry no meta CSP.

**What an attacker can do:** whoever can edit a release (a compromised
maintainer token, a stolen CI secret, a malicious release) gets script execution
on `napture.xyz` in every visitor's browser — enough to swap download links for
a malicious installer, which is exactly the trust anchor the updater signature
exists to protect.

**Smallest fix:** sanitize the rendered HTML (DOMPurify, or render to text and
allow only `p`, `ul`, `ol`, `li`, `strong`, `code`, `a` with `http(s)` hrefs),
and add a meta CSP to each page: `default-src 'self'; script-src 'self'` plus the
two Google hosts the pages really use.

### M3. Update helper scripts are written to predictable paths in the shared temp dir

**Files:** `napture/main/updater.js:478` and `:489` (AppImage), `:506` and `:516`
(portable), `:645` and `:646` (macOS), `:666` and `:667` (NSIS), and the zip
flow's `updater.sh` / `updater.cmd` in the same function; `/tmp/napture-updater.log`
inside the generated Linux script.

**What is wrong:** the helper script and its log have fixed names in
`app.getPath('temp')`, a directory other local users can write to. The file is
written, then spawned by path. There is no private directory and no `O_EXCL`
create.

**What an attacker can do:** a second local account pre-creates the path as a
symlink (clobbering a file the victim can write) or swaps the script between
write and spawn, and gets code run as the user during the next update. Local
only, and only at update time, hence medium rather than serious.

**Smallest fix:** `const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'napture-update-'))`,
write the script inside it with mode `0o700`, pass that path to `spawn`, and put
the log there too.

### M4. Pages that hold the native bridge run under a weak CSP, and the updater window has none

**Files:** `napture/protocol-handler.js:464` and `:651`, `napture/settings-ui.js:351`,
`napture/history-ui.js:73`, `napture/downloads-ui.js:77` (all
`script-src 'self' 'unsafe-inline'`, `connect-src ... http: https: ws: wss:`);
`napture/updater-ui.js:130` (inline `<script>`, no CSP at all), loaded from
`napture/main/updater.js:245-248` with the full `preload.js` bridge.

**What is wrong:** every `napture://` page gets `naptureAPI` — install an update,
install an extension, open a local file, read the history
(`napture/tab-preload.js:1097`). The CSP on those pages still allows inline
script and outbound requests to any host, so it is not a real second line of
defence. The updater window is worse: it loads a file from `userData` with no CSP
and the same bridge.

**What an attacker can do:** nothing today — I looked for an injection into those
pages (extension name and description in the settings list, history and download
titles, the error page's `url`/`desc`) and each one is escaped or set with
`textContent`. But if any future template forgets it, the weak CSP hands over the
whole browser instead of one page. That is why this is medium and not low.

**Smallest fix:** move the inline blocks into files (or nonces), drop
`'unsafe-inline'` from `script-src`, narrow `connect-src` to `napture:`, and give
`updater.html` its own meta CSP with no remote sources.

---

## Low

### L1. Download IPC trusts a path from the renderer

**File:** `napture/main/ipc/downloads.js:23` (`get-file-icon`), `:135`
(`resolveDownloadItemPath`), `:174`, `:182`.

`open-downloaded-file`, `show-downloaded-file-in-folder` and `get-file-icon` take
`itemData.path` from the calling page and hand it straight to `shell.openPath`,
`shell.showItemInFolder` and `app.getFileIcon`. Nothing checks that the path is
inside the download folder or that it is one of the listed downloads. Only the
chrome and `napture://` pages can reach these channels, so this needs an XSS
there (see M4). **Fix:** resolve the id against the download history and use the
stored path, or at least require the path to sit under `downloadPath`.

### L2. A download filename goes into `path.join` without `basename`

**File:** `napture/main.js:8543` — `let savePath = path.join(downloadsDir, name)`
where `name = item.getFilename()`.

Chromium strips path separators from `Content-Disposition` filenames, so I could
not make this traverse today. The guard is one Chromium change away. **Fix:**
`name = path.basename(String(item.getFilename() || '')) || 'download'` before the
join, and skip names that are `.` or empty.

### L3. Session cookies and history are plain on disk

**Files:** `napture/db/history.js:93` (`history.db`: URLs, titles, sessions,
settings, bookmarks, all plain SQLite), `napture/main.js:363`
(`downloads.json`: names, full paths, source URLs), Chromium's own profile for
cookies, cache and local storage.

Cache, cookies, history, settings and session rows are not encrypted, and there
is no master password or profile encryption. On Linux, Electron falls back to
Chromium's basic password store, so the cookie encryption key is a fixed string
and any process running as the user can read every session cookie. Deleting is
done well: `resetAllData` (`db/history.js:485`) deletes the tables and runs
`VACUUM`, and site data uses `session.clearData` + `flushStore`. Napture stores
no passwords of its own; autofill and vaults belong to extensions.
**Fix:** none in code beyond documenting it — but enable the OS keyring
(`--password-store=gnome-libsecret` / `kwallet`) where available, or at least
state the limitation in the privacy policy.

### L4. The engine is an alpha build

**Files:** `package.json` (`electron: 46.0.0-alpha.15`), `versions.json`
(`chromiumVersion: 160.0.8172.0`), castlabs mirror in the `electronDownload`
block.

`npm audit` is clean (0 of 0), but an alpha Electron/Chromium is not a security-
maintained channel: Chromium fixes land in stable, and this build is from the
Widevine fork. **Fix:** move to the castlabs stable line when it has the same
Widevine support, and keep the existing weekly Electron updater pointed at it.

### L5. Google Fonts is fetched before the ad consent

**File:** `Site/index.html:36-38` (preconnect + `fonts.googleapis.com` stylesheet);
`Site/consent.js` only gates AdSense.

The ad script is correctly inert until the visitor accepts (`type="text/plain"`
plus `activateAds`), `ads.txt` is present and matches the AdSense id. But the
font request reaches Google on every page view regardless of the choice, which
weakens the consent message. **Fix:** self-host the two fonts (the app already
ships the woff2 files) or load them only after consent.

---

## What the earlier review named, and where it stands

| Earlier item | State now |
| --- | --- |
| Update signature check | **Fixed properly.** `napture/update-signature.js` pins one Ed25519 key, `downloadUpdateToFile` verifies the bytes on disk before `done()` runs,   and a bad file is deleted (`update-download.js:115-133`). Every caller goes through that wrapper (`main/updater.js:419-425`), including the manual package download. |
| Every release asset signed | **Fixed properly.** `scripts/publish/lib.sh:140` and `:156` give the signing step and the upload guard one list; `sign-assets.sh` refuses to continue without `UPDATE_SIGNING_KEY` and the key is only ever in the environment. |
| Extension signature check | **Fixed properly.** `napture/crx-verify.js` verifies the CRX3 proof over the signed header plus the zip, requires the proof key to hash to the requested store id, and fails closed for CRX2 or   a missing proof. `extensions.js:419` verifies before a single file is extracted. |
| Download danger check | **Fixed properly.** `napture/download-safety.js` warns for executable, installer, script and archive names and MIME types, defaults to Cancel, and stays closed when no dialog exists. |
| Certificate exception scope | **Fixed properly.** `napture/main/certificate-exceptions.js` records a main-frame failure, allows exactly one later navigation to that host, takes the host from the failed request rather than the page, and persists nothing. |
| `ne://` protocol | **Fixed properly.** Not registered (`protocol-handler.js:95-115` registers only `napture`), and   `ne` is in `BLOCKED_SCHEMES` (`external-protocols.js:29`) so a page cannot hand it to the OS either. |

One residual on the update path, not a finding on its own: the `extract` flow
unpacks the verified bundle with `zip.extractAllTo(extractDir, true)`
(`main/updater.js:1043`) without inspecting entry names. Only a holder of the
signing key can produce that zip, so this is trust in the maintainer, not a hole.

---

## Context isolation, navigation and the web→native boundary

These were checked in full and are sound:

- Every browsing `WebContentsView` sets `sandbox: true`, `contextIsolation: true`,
  `nodeIntegration: false`, `webSecurity: true`,
  `allowRunningInsecureContent: false`, `experimentalFeatures: false`,
  `webviewTag: false`, `nodeIntegrationInSubFrames: false`
  (`main.js:2552-2564`), and the popup windows get the same set
  (`main.js:1097-1105`).
- A remote page gets **no** general bridge. `napture/tab-preload.js` exposes
  `naptureAPI` only when the document is `napture:` (`:1097`), and   `file://` is
  deliberately treated as untrusted (`:1050-1058`). The only things every page can
  reach are `__napturePopupBridge` (`:130`, five popup methods, sender-checked in
  `main/ipc/in-app-popups.js`), three fire-and-forget activity channels, and the
  YouTube ad-block scripts.
- Window opens are decided per request: external protocols go to the OS after a
  dialog, script-owned and auth windows become real sandboxed windows, the rest
  become tabs (`main.js:3377-3410`). `did-create-window` re-applies the same
  routing to nested popups (`:3427`).
- Permission requests now prompt for camera, microphone, notifications,
  location, clipboard, Bluetooth, Encrypted Media and NFC
  (`napture/permission-prompts.js:75-117`), with a remembered decision per site
  and container. Remaining silent grants are `fullscreen`, `pointerLock`,
  `clipboard-write`, `idle-detection`, `window-management` and
  `storage-access` (`main.js:8409`), which are low risk.
- `open-external` accepts `http(s)` only (`main/ipc/windows.js:43`,
  `main/ipc/whats-new.js:38`); external protocols ask first and are blocked for
  `file`, `javascript`, `data`, `chrome`, `ne` and `napture`.
- `napture://` path handling rejects `..` and `\` and re-checks every asset path
  with `path.relative` against the renderer folder (`protocol-handler.js:231-296`);
  fonts are limited to `.woff2` under `fonts/`.
- The dev-only channels are registered only when `!app.isPackaged`
  (`main/ipc/dev-tools.js:124`, `main.js:8763`).
- Downloads: a completed file is never run. `openDownloadedFileSafely` warns for
  risky names, and the default button is Cancel.

## Secrets and CI

- No private key, token or password in the tree. The only literals that look like
  keys are public by design: the pinned update public key
  (`update-signature.js:13`), the telemetry RSA public key
  (`telemetryCrypto.js:9`) and the AdSense publisher id
  (`Site/index.html:154`, `Site/ads.txt`).
- No `pull_request_target` in any workflow. `tests.yml` runs on `pull_request`
  with `permissions: contents: read` and no secrets, so a fork PR cannot reach a
  secret. `release.yml` is `workflow_dispatch` only, fails before building when
  `UPDATE_SIGNING_KEY` is missing, and passes the key as an environment variable
  to one step that never prints it.
- `npm audit`: **0 vulnerabilities** (0 low, 0 moderate, 0 high, 0 critical) on
  the committed lockfile.

---

## Top three to fix first

1. **S1** — check extension permissions in the `chrome.tabs` bridge. Until then,
   the permission prompt an extension shows does not describe what it can do.
2. **M1** — make telemetry opt-in with a visible setting.
3. **M4** — a real CSP on the pages that hold the native bridge, and a CSP on the
   updater window. It is the difference between one broken page and a lost
   browser if an injection ever lands.
