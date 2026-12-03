# Napture Website

Static site for [Napture](https://github.com/nebuff/Napture), hosted on GitHub Pages.

Every version, release note and download link on this site is pulled live from the
GitHub Releases API (`https://api.github.com/repos/nebuff/Napture/releases`) — there is
no server, database, or build step. This folder is the site root.

## Pages

| File | Purpose |
| --- | --- |
| `index.html` | Landing page with OS detection and a direct download button for the latest release. |
| `versions.html` | All installers in the latest release, split into standard and advanced formats. |
| `releases.html` | Every release, with its GitHub notes and attached installers. |
| `site.js` | Shared GitHub helpers: release fetching/caching, asset parsing, platform detection. |
| `app.js` | Landing page behaviour (platform detection, hero animation). |
| `vendor/marked.min.js` | Vendored Markdown renderer for release notes. |

## Deploying to GitHub Pages

1. Push this folder to the repository.
2. In GitHub, open **Settings → Pages**.
3. Under **Build and deployment → Source**, choose **GitHub Actions**.
4. Push to `main` (or run the `Deploy site to GitHub Pages` workflow manually).

The workflow in `.github/workflows/pages.yml` uploads `Site` as the site root.

The site uses relative links, so it works both at `https://nebuff.github.io/Napture/`
and on a custom domain. If you add a custom domain, update the canonical URL and
`og:url` tags in `index.html`, `versions.html`, `releases.html`, plus `sitemap.xml`,
`robots.txt` and `llms.txt`.

## Local preview

```bash
cd Site
python3 -m http.server 8000
# then open http://localhost:8000/
```

Opening `index.html` directly with `file://` also mostly works, but the GitHub API
requests may be blocked, so a small local server is recommended.

## Notes

- Downloads point at the release assets uploaded by the release workflow; only files named
  `napture-<version>-<arch>-<os>[-portable].<ext>` are listed.
- Release notes are rendered as Markdown and come straight from the GitHub release body.
- The unauthenticated GitHub API allows 60 requests per hour per IP; responses are cached
  in `sessionStorage` for 5 minutes to stay well under that.
