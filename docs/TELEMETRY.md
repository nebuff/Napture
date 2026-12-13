# Telemetry in Napture

Telemetry is off until the user turns it on. Nothing is sent before that: no
startup ping, no crash report, and no crash or error handler is installed.

The user makes the choice in first-run setup, on the Welcome step, or later in
Settings, under Privacy & Security, with the switch "Send crash reports and
basic usage data". Turning the switch off stops the hourly ping and removes the
crash handlers.

The choice is saved as the `telemetry` setting, which defaults to `false`. It is
kept on this computer and is not copied by Sync.

## What is sent

**Hourly usage ping**

- Napture version
- Release channel
- Commit hash
- Platform
- CPU architecture
- A timestamp

**Crash report**

- The same version, channel, commit, platform and architecture
- The crash stack trace, or the failure reason for a crashed renderer or child
  process
- A component name (`main-process`, `unhandled-promise`, `renderer`, or the
  child process type)

Crash reports remove the user name, the home directory, Windows and macOS user
paths, email addresses and tokens before they are sent.

## What is not sent

- Page contents, page text, form values or passwords
- The address of the open page
- Browsing history, bookmarks, downloads or settings

## How it is sent

Reports are encrypted on the computer and posted to
`https://telemetry.nebuff.xyz/v1/report`. A report that cannot be delivered is
kept in `telemetry.json` in the user data folder for at most 48 hours, at most
ten reports, and is tried again on the next start.
