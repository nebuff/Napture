# Privacy Policy for Napture

**Last Updated:** December 10, 2026

One of the goals of Napture is to remove the data collection that comes with Chromium, and thus we don't collect any data from the user in the Napture browser or on the Napture website.

We can't always assure that no data is sent from the browser to Google or other third parties, but we try our best to achieve that. For that case, also check out the [Chromium privacy documentation](https://www.chromium.org/Home/chromium-privacy/).

---

## What we don't collect

- **No usage data.** No usage pings, install counters, session timers or feature reports.
- **No crash reporting.** If something breaks, the details stay in your local logs. Nothing is uploaded to us.
- **No account, no email, no profiling.** Napture never asks who you are, and we never build a picture of what you browse.
- **Nothing to sell.** There is no measurement vendor or data broker attached to the browser, and we never sell data ourselves. The website does show ads through Google AdSense (see [This website](#this-website)).

## What stays on your device

Everything that makes the browser yours lives in a local database on your computer, and only there:

- Browsing history and visited URLs
- Bookmarks and folders
- Open tabs, hibernation state and session restores
- Containers, site settings and permissions
- Appearance, search and behaviour preferences

Clearing that data in Settings clears it locally and for good. We hold no copy of it.

Napture does not encrypt these files itself. History, sessions, settings and bookmarks live in `history.db`, the download list in `downloads.json`, and the downloaded files in your downloads folder. They are protected by your user account and its file permissions. Cookies are written by Chromium, which uses the system store (DPAPI, Keychain or libsecret) when one is available, and a built-in key when it is not. See [What Napture stores on disk](https://github.com/nebuff/Napture/blob/main/docs/DISK_DATA.md) for the full list.

## The few times Napture uses the network

Napture only reaches out for things the browser genuinely needs:

- **Update checks.** The updater asks the public GitHub Releases API whether a newer version exists. GitHub sees that request like any other web request (IP address and user agent). No identifier about you or your browsing is attached, and portable or package-manager builds can be updated by hand instead.
- **Sync, only if you turn it on.** Bookmarks, history and settings are encrypted on your device before upload; the sync server stores ciphertext it cannot read. To let you manage paired devices it keeps minimal metadata: device name, platform, connection timestamps and a device identifier.
- **Search suggestions, only if you turn them on.** What you type in the address bar goes to the search engine you picked so it can return completions. History and bookmark suggestions are matched locally and never leave the device.
- **Favicons.** Tab icons are loaded from the site itself; when a site has none, a public favicon lookup (Google's favicon service) is used, which shares the requested domain and your IP address with it.
- **Sites you visit.** Any website you open sees your IP address and whatever your browser sends, exactly as it would in any other browser.

Depending on your platform and build, Chromium's component updater may also fetch parts such as the Widevine DRM module from Google. That traffic belongs to Chromium, not to us.

## This website

napture.xyz is a static site served by GitHub Pages. We run no visitor measurement and provide no account, comment box or advertising pixel of our own. Versions, downloads and release notes are read straight from the public GitHub API, so GitHub sees those requests. GitHub may keep standard access logs for security; see the [GitHub Privacy Statement](https://docs.github.com/site-policy/privacy-policies/github-privacy-statement).

We show ads on this site through Google AdSense. Google and its partners may use cookies or similar identifiers to serve and measure those ads, including personalized ads based on your visits to this and other sites. We do not receive or store any of that data ourselves. You can review the data Google uses and manage ad personalization in [Google's Ads Settings](https://adssettings.google.com/) and read [How Google uses information from sites that use its services](https://policies.google.com/technologies/partner-sites). Advertising cookies can also be blocked in your browser or with an ad blocker.

The AdSense script is only loaded after you choose **Accept ads** in the cookie notice, and no request is made to Google until then. Rejecting leaves ads off. You can change your choice at any time with the **Cookie settings** link in the footer; it is stored in your browser's local storage, not on our servers.

## Third parties

We rely on GitHub for hosting and releases, on Google AdSense for the ads on this website, on our own sync server for optional sync, and on the search engine and favicon service you or the browser pick. Each of them handles data under its own policy, and none of them receive anything from us beyond the requests described above (for AdSense, the ad requests your browser makes directly to Google).

## Changes

If this policy changes, the date at the top changes with it. We will not quietly widen what we collect.

## Contact

Questions, corrections or concerns: [nebuff@proton.me](mailto:nebuff@proton.me)
