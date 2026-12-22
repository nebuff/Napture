# Napture Website

Static site for [Napture](https://github.com/nebuff/Napture), hosted on GitHub Pages.

Every version, release note and download link on this site is pulled live from the
GitHub Releases API (`https://api.github.com/repos/nebuff/Napture/releases`) — there is
no server, database, or build step. This folder is the site root.

## Pages

| File | Purpose |
| --- | --- |
| `index.html` | Landing page with OS detection, an overview of the features, and the latest release with collapsible notes and downloads. |
| `versions.html` | Download questionnaire (OS → platform → install method) with every installer behind a "Show all" toggle. |
| `releases.html` | Every release, with collapsible GitHub notes and download lists. |
| `site.js` | Shared GitHub helpers: release fetching/caching, asset parsing, platform detection, and the new-release banner shown on every page for a day after a release. |
| `app.js` | Landing page behaviour (platform detection, hero animation). |
| `vendor/marked.min.js` | Vendored Markdown renderer for release notes. |
| `sanitize.js` | Allow-list sanitizer that every marked result passes through before it reaches the page. |

## Deploying to GitHub Pages

1. Push this folder to the repository.
2. In GitHub, open **Settings → Pages**.
3. Under **Build and deployment → Source**, choose **GitHub Actions**.
4. Push to `main` (or run the `Deploy site to GitHub Pages` workflow manually).

The workflow in `.github/workflows/pages.yml` uploads `Site` as the site root.

The site is served at `https://napture.xyz/`. All internal links are relative, so it
still works at `https://nebuff.github.io/Napture/` if the custom domain is ever removed.

### Custom domain DNS

In **Settings → Pages → Custom domain** enter `napture.xyz` (no `CNAME` file is needed
for Actions-based deployments). At the DNS provider, set:

| Type | Name | Value |
| --- | --- | --- |
| A | `@` | `185.199.108.153`, `185.199.109.153`, `185.199.110.153`, `185.199.111.153` |
| CNAME | `www` | `nebuff.github.io` |
| TXT | `_github-pages-challenge-nebuff` | the token shown by GitHub when verifying the domain |

Remove any parking or URL-redirect records first. Once the DNS check passes and the
certificate is issued, enable **Enforce HTTPS**. If the domain changes, update the
canonical, `og:url`, `og:image` and `twitter:image` URLs in every HTML page, the JSON-LD
blocks in their `<head>`, plus `sitemap.xml`, `robots.txt` and `llms.txt`.

## Local preview

From the repository root:

```bash
npm run site
# then open http://localhost:8000/
```

Pass a port if 8000 is taken: `npm run site -- 9000`. The server is
`scripts/serve-site.js`, a dependency-free static file server for this folder.

Without Node you can use Python instead:

```bash
cd Site
python3 -m http.server 8000
```

Opening `index.html` directly with `file://` also mostly works, but the GitHub API
requests may be blocked, so a small local server is recommended.

## Notes

- Home links use `./` instead of `index.html`. GitHub Pages serves the same file at both
  `/` and `/index.html`, so linking the file name makes Google crawl a duplicate URL that
  the canonical tag then has to consolidate. Keep the canonical pointing at `/`.
- The footer is duplicated in `ReportPage/public/index.html` and uses full
  `https://napture.xyz/` links so both sites show the exact same footer.
- Downloads point at the release assets uploaded by the release workflow; only files named
  `napture-<version>-<arch>-<os>[-portable].<ext>` are listed.
- Release notes are rendered as Markdown and come straight from the GitHub release body.
- The unauthenticated GitHub API allows 60 requests per hour per IP; responses are cached
  in `sessionStorage` for 5 minutes to stay well under that.
