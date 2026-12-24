**Last Updated:** December 21, 2026

Napture is built to remove the data collection that comes with Chromium. We do not collect data from you in the Napture browser. On the Napture website, we do not collect visitor data ourselves. Cloudflare processes connection data to protect napture.xyz from DDoS attacks, as described in [This website](#this-website).

We cannot guarantee that the browser never sends data to Google or other third parties. We work to keep that to a minimum. For more detail, see the [Chromium privacy documentation](https://www.chromium.org/Home/chromium-privacy/).

## What we don't collect

- **No usage data.** We do not use usage pings, install counters, session timers, or feature reports.
- **No crash reporting.** If something breaks, the details stay in your local logs. Nothing is uploaded to us.
- **No accounts, email, or profiling.** Napture never asks who you are. We do not build a picture of what you browse.
- **Nothing to sell.** No tracking company or data broker is attached to the browser. We never sell data ourselves. The website does show ads through Google AdSense (see [This website](#this-website)).

## What stays on your device

The data that makes Napture yours stays in a local database on your device and nowhere else:

- Browsing history and visited URLs
- Bookmarks and folders
- Open tabs, hibernation state, and saved sessions
- Containers, site settings, and permissions
- Appearance, search, and behavior preferences

When you clear this data in Settings, Napture deletes it from your device. We keep no copy.

Napture does not encrypt these files itself. History, sessions, settings, and bookmarks are stored in `history.db`. The download list is in `downloads.json`, and downloaded files are in your downloads folder. Your user account and its file permissions protect them. Chromium writes cookies. It uses the system store (DPAPI, Keychain, or libsecret) when one is available. When no system store is available, it uses a built-in key. See [What Napture stores on disk](https://github.com/nebuff/Napture/blob/main/docs/DISK_DATA.md) for the full list.

## The few times Napture uses the network

Napture only connects to the network for things the browser needs:

- **Update checks.** The updater asks the public GitHub Releases API if a newer version exists. GitHub sees this request like any other web request, including your IP address and user agent. The request contains no identifier about you or your browsing. For portable or package-manager builds, you can update by hand instead.
- **Sync, only when you turn it on.** Napture encrypts bookmarks, history, settings, containers, and cookies (including sign-in tokens) on your device before upload. The sync server stores only encrypted data that it cannot read. To let you manage paired devices, it keeps a small set of details: device name, platform, connection times, and a device identifier. See the [Napture Sync Privacy Policy](https://sync.napture.xyz/privacy) for the full details.
- **Search suggestions, only when you turn them on.** What you type in the address bar goes to the search engine you chose so it can return suggestions. Napture matches history and bookmark suggestions locally, and they never leave your device.
- **Favicons.** Napture loads tab icons from the site itself. If a site has no icon, Napture uses Google's public favicon service, which shares the requested domain and your IP address with Google.
- **Sites you visit.** Every website you open sees your IP address and the data your browser sends, as it would in any other browser.

Depending on your platform and build, Chromium's component updater may also download parts from Google, such as the Widevine DRM module. That traffic comes from Chromium, not from Napture.

## This website

napture.xyz is a static website hosted on GitHub Pages. We do not measure visitors ourselves. We do not provide accounts, comment boxes, or our own advertising pixels. The site reads versions, downloads, and release notes directly from the public GitHub API, so GitHub sees those requests. GitHub may keep standard access logs for security. See the [GitHub Privacy Statement](https://docs.github.com/site-policy/privacy-policies/github-privacy-statement).

Cloudflare is the DDoS protector between napture.xyz and everything behind that domain. Every request to napture.xyz, including its pages, files, subdomains and any other service behind the domain, passes through Cloudflare before it reaches its origin. Cloudflare sees standard connection data such as your IP address, the requested URL, request and response headers, browser details and timestamps. It uses that data to route requests, block abusive traffic and protect the domain from distributed denial-of-service (DDoS) attacks. Cloudflare handles that data under the [Cloudflare Privacy Policy](https://www.cloudflare.com/privacypolicy/). We do not use Cloudflare to track you or build a profile of your browsing.

We show ads on this site through Google AdSense. Google and its partners may use cookies or similar identifiers to serve and measure ads. These ads may be personalized based on your visits to this and other sites. We do not receive or store any of that data ourselves. You can review the data Google uses and manage ad personalization in [Google's Ads Settings](https://adssettings.google.com/) and read [How Google uses information from sites that use its services](https://policies.google.com/technologies/partner-sites). You can also block advertising cookies in your browser or with an ad blocker.

Napture loads the AdSense script only after you select **Accept ads** in the cookie notice. Before then, the page makes no request to Google. If you reject ads, the site keeps them off. You can change your choice at any time with the **Cookie settings** link in the footer. Napture stores that choice in your browser's local storage, not on our servers.

## Third parties

Cloudflare protects napture.xyz and everything behind that domain from DDoS attacks and routes its traffic. GitHub hosts the website and releases. Google AdSense provides the ads on this website. Our own sync server handles optional sync. The search engine and favicon service you or the browser choose provide search suggestions and favicons. Each provider handles data under its own policy. Each receives only the data it needs to provide its part of the service, as described above. For AdSense, your browser sends ad requests directly to Google.

## Changes

When this policy changes, we update the date at the top. We will not quietly widen what we collect.

## Contact

If you have questions, corrections, or concerns, email [nebuff@proton.me](mailto:nebuff@proton.me).
