# What Napture stores on disk

Napture keeps your data on your own computer. It does not keep a copy on a
server.

All of it lives in one app data folder:

| System | Folder |
| --- | --- |
| Windows | `%APPDATA%\Napture` |
| macOS | `~/Library/Application Support/Napture` |
| Linux | `~/.config/Napture` |

A development build uses `napture-dev` in the same place, so it does not touch
your normal profile.

## The files

| What | Where | Encrypted by Napture |
| --- | --- | --- |
| Browsing history | `history.db`, table `history` | No |
| Saved tabs and open sessions | `history.db`, table `sessions` | No |
| Settings and preferences | `history.db`, table `settings` | No |
| Bookmarks and folders | `history.db`, table `bookmarks` | No |
| Download list | `downloads.json` | No |
| Downloaded files | Your downloads folder, or the folder you picked in Settings | No |
| Cookies | `Network/Cookies` inside the app data folder | See below |
| Site data (local storage, IndexedDB) | `Local Storage`, `IndexedDB` and related folders | No |
| Web cache | `Cache` and `Code Cache` | No |

`history.db` is a SQLite database. `downloads.json` is a JSON file. You can open
both with any SQLite viewer or text editor.

## Cookies

Napture does not encrypt cookies itself. Chromium writes them, and it uses the
system store when it can:

- Windows: DPAPI, tied to your Windows user account.
- macOS: Keychain.
- Linux: libsecret (GNOME Keyring, KWallet) when one is running. Without a
  keyring, Chromium uses a built-in key that ships with Chromium, so the value is
  easy to read.

## What protects this data

Napture adds no encryption of its own to the files above. They rely on your user
account and the file permissions of the operating system. Anyone who can sign in
as you, or read your disk, can read them.

Clearing the data in Settings removes it from these files. Clearing cookies and
site data removes the matching files in the profile folders.

## Delete Napture

Settings > Reset & Maintenance > Delete Napture removes all Napture data and
uninstalls Napture. You must type DELETE to confirm. It works from the Settings
window and from the Settings tab. It closes all windows, deletes the Napture
data folders listed above, the update cache, Napture-only temp folders and
Linux desktop entries, then removes the app:

- Windows: runs the Napture uninstaller silently. A portable copy deletes its
  own program file after Napture exits. If no uninstaller or program file can be
  removed, remove the Napture folder by hand.
- macOS: moves Napture.app to the Trash. If Finder cannot move it, Napture
  removes a user-owned bundle directly or asks for administrator rights. If
  Napture is not running from a bundle, remove the app by hand.
- Linux: deletes the AppImage file, or removes the install folder. A deb or rpm
  package is removed with the system package manager, and a root-owned install
  folder is removed with `rm`, after the desktop asks for administrator
  permission (pkexec or systemd-run). If no permission dialog is available,
  Napture shows the exact command to run in a terminal.

## What is not here

- Your browsing data is not uploaded anywhere. There is no account.
- Optional sync sends encrypted data to the sync server. The encryption happens
  on your device before upload. The sync key is a setting in `history.db`, so it
  is in this folder too, and Napture does not encrypt it.
- Update checks, search suggestions and favicons are network requests, not
  stored files.
