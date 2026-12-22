# Napture Report Page

The small report website behind `https://report.napture.xyz`. It is a step by
step onboarding-style form, plus a plain Node.js server with **no npm
dependencies** that turns a finished report into a GitHub issue in
`nebuff/Napture`.

It lives next to `Site/` and does not touch the GitHub Pages setup.

## What it does

1. **What's affected?** Napture browser itself, Napture website, an extension, or something else.
2. **Is this a security issue?** A clear explanation is shown. If the answer is
   yes, the form stops, nothing is submitted, and the visitor is sent to
   GitHub private vulnerability reporting:
   <https://github.com/nebuff/Napture/security/advisories/new>. The same link
   also appears as a second button on the review and success screens, and the
   server rejects security reports on its own.
3. **What kind of report?** Bug or Feature idea.
4. **Short title and details.** For a bug: what you did, what you expected,
   what happened instead. For a feature: what you want and why.
5. **Version and operating system** (with a "Copy from Napture" hint and an
   optional "not sure" option) and an optional screenshot (PNG or JPG, up to
   5 MB).
6. **Optional name or handle and contact**, plus a Cloudflare Turnstile spam
   check when both Turnstile keys are set.
7. **Review, submit, and success** with a link to the new GitHub issue.

The issue gets the label `bug` or `enhancement`, plus `reported-by-web`. Every
user value is escaped as plain Markdown (never raw HTML). The body has clear
headings, a visible note that it came from report.napture.xyz, and a hidden
marker line (`<!-- napture-report-site:v1 -->`).

### Screenshots

If a screenshot is attached, the server first uploads it to GitHub's attachment
store (`POST https://uploads.github.com/user-attachments/assets`) and puts the
returned image URL in the issue body. That endpoint is not part of the
documented REST API. GitHub rejects its use with a GitHub App installation
token. The server never fails a report because of that: the issue is still
created, the visitor still gets the new issue link, and the body has a clear
note that a screenshot was included but could not be attached. Contributors
can then drag the image into the issue by hand. The same note appears when a
token is missing the `Contents: read and write` permission.

Issues are created by a GitHub App bot, so GitHub shows the bot badge next to
the author. A fine-grained personal access token is still supported as a
fallback when `GITHUB_APP_ID` is not set.

## Files

| Path | Purpose |
| --- | --- |
| `server.js` | HTTP server: static files, `/api/config`, `/api/report`, `/healthz`. |
| `lib/validation.js` | Field checks, length limits, security rejection, magic-byte image check. |
| `lib/markdown.js` | Markdown / plain-text escaping and filename cleanup. |
| `lib/payload.js` | Issue title, labels and body builder. |
| `lib/github.js` | GitHub REST calls: issue creation and screenshot upload. |
| `lib/github-app.js` | GitHub App auth: RS256 JWT signing, installation token exchange, in-memory cache. |
| `lib/turnstile.js` | Server-side Turnstile verification (skipped when keys are empty). |
| `lib/rate-limit.js` | In-memory per-IP rate limiter. |
| `lib/config.js` | Environment variables and the tiny `.env` reader. |
| `public/` | The page: `index.html`, `styles.css`, `app.js`, `footer.js`, and brand assets. The footer matches napture.xyz. |
| `Dockerfile`, `docker-compose.yml` | Container setup for the iMac server. The Compose file mounts `keys/napture-report.pem` read-only. |
| `.env.example` | Copy to `.env` and fill in. `.env` and key files are git-ignored. |

Unit tests live in `tests/report-page/` and run with the rest of the repository
suite from the repository root:

```bash
npm test
```

## Safety rules

- Security reports can never be opened as public issues. The page stops on
  "yes", and the server answers `SECURITY_REDIRECT` without calling GitHub.
- Empty or too short fields are rejected; title and text fields have upper
  length limits (title 120, detail fields 4000 characters each).
- The request body is capped at 8 MB, which fits a 5 MB screenshot as base64.
- Per-IP rate limit: 5 report attempts per 10 minutes, kept in memory only.
  Behind Cloudflare Tunnel the key is `CF-Connecting-IP`, then
  `X-Forwarded-For`, then the socket address.
- Uploads must be PNG or JPG under 5 MB, checked by magic bytes. The declared
  file type and file name are not trusted.
- The token stays on the server. It is never sent to the browser, never put in
  a URL, and never written to the logs. The server logs only method, path,
  status and time.
- No telemetry, no analytics, no cookies. The only third-party requests are
  the Turnstile script, only when Turnstile is enabled, and the Product Hunt
  badge image in the footer.

## Environment variables

| Variable | Default | Notes |
| --- | --- | --- |
| `GITHUB_APP_ID` | (empty) | GitHub App id. When set with a private key, issues are created as the App bot. |
| `GITHUB_APP_PRIVATE_KEY_PATH` | (empty) | Path to the App `.pem` file. Compose mounts `./keys/napture-report.pem` at `/run/secrets/app.pem` and sets this to `/run/secrets/app.pem`. |
| `GITHUB_APP_PRIVATE_KEY` | (empty) | Inline App private key, as an alternative to the path. Use `\n` for newlines. |
| `GITHUB_INSTALLATION_ID` | (empty) | Optional. When empty, the server looks up the installation for `GITHUB_REPO` once. |
| `GITHUB_TOKEN` | (empty) | Fallback token, used only when `GITHUB_APP_ID` is not set. The issue author is then the token owner, not a bot. |
| `GITHUB_REPO` | `nebuff/Napture` | Repository that receives the issues. |
| `TURNSTILE_SITE_KEY` | (empty) | Public widget key. Turnstile is enabled only when both keys are set. |
| `TURNSTILE_SECRET_KEY` | (empty) | Secret key, server only. |
| `HOST_PORT` | `8787` | Host port published on `127.0.0.1` by Docker Compose. |
| `RATE_LIMIT_MAX` | `5` | Optional. Attempts allowed per IP per window. |
| `RATE_LIMIT_WINDOW_MS` | `600000` | Optional. Window length in milliseconds. |

For local runs outside Docker, `PORT` (default `8787`) and `HOST` (default
`0.0.0.0`) are also read. `server.js` loads `ReportPage/.env` if it exists, and
real environment variables win over the file.

## Create the GitHub App (recommended)

Reports are posted by a GitHub App, so the issues show the bot badge.

1. Open <https://github.com/settings/apps/new> (or, for the `nebuff`
   organization, <https://github.com/organizations/nebuff/settings/apps/new>).
2. **GitHub App name:** `Napture Report Bot`.
   **Homepage URL:** `https://report.napture.xyz`.
3. **Webhook:** clear **Active**. No webhook is needed.
4. **Callback URL / Request user authorization:** leave empty. No redirect is
   needed.
5. **Repository permissions:**
   - **Issues:** Read and write (creates the issue).
   - **Contents:** Read and write.
   - **Metadata:** Read (selected automatically).
6. Click **Create GitHub App**. On the App's **General** page, copy the
   **App ID**.
7. Open **Install App** → **Install** next to `nebuff` → choose **Only select
   repositories** → `nebuff/Napture` → **Install**.
8. On the App's **General** page, scroll to **Private keys** and click
   **Generate a private key**. GitHub downloads a `.private-key.pem` file.
   Put it on the server as `ReportPage/keys/napture-report.pem`.
9. In `ReportPage/.env`, set `GITHUB_APP_ID=<app id>`. Leave
   `GITHUB_APP_PRIVATE_KEY_PATH` empty (Docker Compose sets it) and leave
   `GITHUB_TOKEN` empty.

The server signs a short-lived JWT with the key, exchanges it for an
installation token, and caches the token in memory until shortly before it
expires. If GitHub answers `401`, the server gets a new token once and retries
once. `GITHUB_INSTALLATION_ID` is optional: when it is empty, the server finds
the installation for `GITHUB_REPO` through
`GET /repos/{owner}/{repo}/installation`.

Do not commit the key or `.env`. Both are in `.gitignore`, and `.dockerignore`
keeps the `keys` folder out of the image. The Compose file mounts the key
read-only. The container runs as the unprivileged `node` user, so the key file
must be readable by that user:

```bash
mkdir -p keys
cp ~/Downloads/napture-report-bot.*.private-key.pem keys/napture-report.pem
chmod 644 keys/napture-report.pem   # read-only mount; only the container reads it
```

If `GITHUB_APP_ID` is not set, the server falls back to `GITHUB_TOKEN`.
The Compose file expects the key file to exist. If you use only the token
fallback, delete the `volumes:` block from `docker-compose.yml`.

### Fallback: fine-grained personal access token

Use this only if you do not want a GitHub App. Issues will be created by the
token owner, without the bot badge.

1. Open <https://github.com/settings/personal-access-tokens/new>.
2. **Token name:** `napture-report-page`.
3. **Resource owner:** `nebuff`.
4. **Repository access:** Only select repositories → `nebuff/Napture`.
5. **Permissions:**
   - **Issues:** Read and write (creates the issue).
   - **Contents:** Read and write (needed only to attach screenshots; read-only still works for text-only issues).
   - **Metadata:** Read (selected automatically).
6. Generate the token and copy it once into `GITHUB_TOKEN=github_pat_...` in
   `ReportPage/.env`.

Never commit `.env`. It is already covered by the repository `.gitignore`.

**Turnstile (optional):** create a Turnstile widget for `report.napture.xyz` in
the Cloudflare dashboard, then set `TURNSTILE_SITE_KEY` and
`TURNSTILE_SECRET_KEY` in `.env`. Recreate the container to pick up the change:
`docker compose up -d`.

## Start it on the iMac (Docker)

The iMac only needs Docker (Docker Desktop or Docker Engine with the Compose
plugin) and `cloudflared`.

```bash
# 1. Get the code (after this branch is merged into main).
git clone https://github.com/nebuff/Napture.git
cd Napture/ReportPage
# If you already have the repository: git pull && cd ReportPage

# 2. Put the GitHub App private key in place, create the env file.
mkdir -p keys
cp ~/Downloads/napture-report-bot.*.private-key.pem keys/napture-report.pem
chmod 644 keys/napture-report.pem
cp .env.example .env
chmod 600 .env
nano .env            # set GITHUB_APP_ID=... ; leave GITHUB_TOKEN empty

# 3. Build and start.
docker compose up -d --build

# 4. Check it.
docker compose ps
docker compose logs --tail=50
curl -s http://127.0.0.1:8787/healthz
```

`restart: unless-stopped` starts the container again after a reboot. The
container has a read-only root filesystem, drops all Linux capabilities, runs as
the unprivileged `node` user, and is limited to 192 MB of RAM. It uses about
50–80 MB in practice.

Useful commands:

```bash
docker compose logs -f              # follow logs
docker compose restart              # restart
git pull && docker compose up -d --build   # update after a new commit
docker compose down                 # stop
```

The port is published as `127.0.0.1:8787`, so it is reachable from the iMac
itself only. Do not change it to `0.0.0.0`; `cloudflared` connects over
loopback.

## Cloudflare Tunnel for report.napture.xyz

Add this hostname to the tunnel that runs on the iMac. Put the new rule
**above** the catch-all rule at the end of `ingress:` in the tunnel config
(usually `~/.cloudflared/config.yml` or `/etc/cloudflared/config.yml`):

```yaml
ingress:
  - hostname: report.napture.xyz
    service: http://localhost:8787
  # ... your existing rules ...
  - service: http_status:404
```

Then create the DNS record and restart the tunnel:

```bash
cloudflared tunnel route dns <your-tunnel-name> report.napture.xyz
# macOS (Homebrew service):
brew services restart cloudflared
# Linux service:
sudo systemctl restart cloudflared
```

Check it from the iMac:

```bash
curl -sI https://report.napture.xyz/healthz
```

No extra Cloudflare settings are needed. The app reads `CF-Connecting-IP` for
the rate limit and only listens on loopback. Turnstile is optional; leave its
keys empty to use the form without a spam check.

## API

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/` | The report page. |
| `GET` | `/styles.css`, `/app.js`, `/assets/*` | Static files. |
| `GET` | `/api/config` | Public config: Turnstile site key (or null), whether reporting is configured, security link. Never returns any secret. |
| `POST` | `/api/report` | JSON report. Returns `201 { ok, issueUrl, issueNumber, screenshotUploaded }`. |
| `GET` | `/healthz` | `{ ok: true }`. Used by the container health check. |

`POST /api/report` error codes: `SECURITY_REDIRECT` (422), `INVALID_*` /
`TURNSTILE_FAILED` / `INVALID_JSON` (400), `PAYLOAD_TOO_LARGE` (413),
`RATE_LIMITED` (429), `NOT_CONFIGURED` (503), `GITHUB_ERROR` (502).
