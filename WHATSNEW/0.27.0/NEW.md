## First-run setup

Napture now walks a new profile through setup instead of dropping you into an empty window.

- The wizard has five steps: Welcome, Panels and widgets, Experience, Import, Finish.
- Choose a starting panel layout, then set your privacy and experience defaults.
- Import your data from another browser or from a bookmark file.
- Skipping is fine. The wizard comes back only until the profile finishes setup.

## A new look

Settings, History, Downloads, Grimoire, About and the new wizard now build from one design system. A change to a button now reaches every page.

- Pages fade and slide between views.
- The window can use the material of your system. Napture uses Acrylic on Windows 11, vibrancy on macOS, blur on KDE, and blur on GNOME when Blur My Shell is installed. Other systems keep the solid background.
- Menus that float on that material now blur the page behind them, so the page stays soft and readable.
- System pages with no colour of their own take their tone from the last website you opened.

## Address bar

- The address bar has a new look.
- The suggestion card is now its own panel. It sits under the bar, flips above it near the bottom of the window, and stays in line wherever the bar is.
- The three-dot menu on the bar is rebuilt. Reader, containers and permissions live in one place.

## Permissions

Camera, microphone, notifications, location, clipboard reads, Bluetooth, protected media and NFC used to be given without a question. Now Napture asks.

- Each prompt offers allow, once, or block.
- Napture keeps the answer for that site and that container, so it does not ask again.

## Security

- Napture checks every update against a signing key built into the app, and it refuses an update that does not match.
- Extensions must carry a valid signature before they load.
- A certificate warning now covers one page load, not the rest of the session.
- Napture warns you before it opens a risky download.
- Every release file is signed in CI, and the update check downloads the matching signature.
- The ne:// protocol is gone.

## Languages

- A new language setting offers English (United States), English (Canadian) and Cute Engwish.

## Fixes

- YouTube no longer shows a black player on a fresh tab. Before, the video came back only after a reload.
- Pre-roll and mid-roll ads are removed before the player reads them, and the ad requests that are left get blocked.
- Closing a tab now closes the popup windows it opened, so audio stops with the tab and Napture can quit.
- The horizontal bar lines up with the other panels, and its spacing is even.
- Pinned sites, tabs and bookmarks are polished to match each other.

## Website

- The site footer now shows the Product Hunt badge.
- The site shows how many downloads the releases have.
- The site asks before it loads ads, and a new ads.txt file lists the ad seller.
