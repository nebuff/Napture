# Security Policy

## Supported Versions

Only the [latest official release](https://github.com/nebuff/Napture/releases/latest) of Napture receives security updates. Older versions are not supported and do not receive backported security fixes.

Pre-release builds may include security patches that have not yet landed in a stable release, so they can offer the same or higher level of security coverage. However, pre-release builds may also contain regressions or breakage. For daily use, always use the latest stable release.

`@nebuff` monitors RSS feeds for emerging internet security news so that Napture can be patched quickly **if** the browser is affected. This is a monitoring practice, not a guarantee of same-day fixes.

## Reporting a Vulnerability

**Do not report security vulnerabilities through public GitHub issues, discussions, or pull requests.**

### GitHub Private Vulnerability Reporting (Preferred)

Use GitHub's built-in private reporting workflow:

- Go to the repository's **Security** tab and click **"Report a vulnerability"**.
- This opens a **private draft security advisory** visible only to the repository maintainers.

Reports submitted and accepted through this process will be disclosed publicly once resolved, and will receive a security advisory identifier. Reporters will be credited in the advisory unless they prefer otherwise.

### Email

If you cannot use GitHub's private reporting (for example, you do not have a GitHub account), email:

**nebuff@proton.me**

### What to include

Please provide as much of the following as possible to help with triage:

- A description of the vulnerability and its potential impact.
- Steps to reproduce (proof-of-concept code if available).
- The affected version or commit of Napture.
- Any known mitigations or workarounds.

### What to expect

- Reports are acknowledged, and the reporter is kept informed through the private advisory.
- A fix is developed in collaboration with the reporter where appropriate.
- A public security advisory is published after the fix is released, with credit to the reporter.
