## Build your own browser

<img width="1920" height="1032" alt="image" src="https://github.com/user-attachments/assets/fb81f932-73af-4dfd-a02f-ce97457d8908" />

The biggest change is the brand-new **Panel Layout** editor: the entire browser chrome is now yours to arrange.

- Open it from the Napture menu → **Edit Layout**, or right-click any panel. The chrome dims and a floating editor bar appears.
- Every control is a widget: Napture menu, back, forward, reload, home, address and search bar, tabs, pinned sites, bookmarks, downloads, history, Active Widgets, window controls, flexible space, separators, and custom links.
- Open **Widgets** to browse the palette with search, then click to add a widget to the selected panel or drag it exactly where you want it. Widgets already on a panel show where they live, and dragging them moves them instead of making a duplicate.
- Add panels on the top, bottom, left, or right edge, stack several on the same edge, reorder them, move them to another edge, or remove them. The top bar always stays; the left panel can be removed and added back.
- Resize with the **Size** slider and −/+ stepper, or drag the edge of a vertical panel. Widgets scale along with the panel, narrow vertical panels fold into a compact icon rail, and horizontal bars keep a fixed height.
- Panel settings toggle a divider on the page-facing edge and **Panel cut-off**, which stops a horizontal bar where the side panel begins.
- Per-widget settings switch pinned sites between icons and rows, and tabs and bookmarks between full width and icons. The address bar can be resized from its drag handle, and each widget's chip offers configure and remove.
- **Reset** restores the default layout, **Done** saves and leaves, and every change is saved automatically.
- **Settings → Toolbar** adds three starting presets and saved layouts: name the arrangement you have now, then apply or delete it later. Saving under an existing name updates that layout.

## What's New is here

Napture now tells you what changed after an update, without sending you to GitHub.

- A What's New window opens automatically for the exact version you installed — beta releases show beta notes only.
- Notes can include images from GitHub or bundled with the app, and links open in your default browser.
- Closed the window with X? An **Updated Napture!** card waits in Active Widgets with a **See what's new** button.
- **Got it** dismisses the notes for this version, and dismissing the card stops the reminder from coming back.
- Versions without notes show nothing at all.

## Bookmarks

- New **Open Folders in a Menu** option in the bookmarks widget settings. Folders open as a compact menu with favicons and nested submenus instead of pushing the rest of the list down.
- Pair it with **Hover to Open Folders** to open a folder just by hovering over it.
- Picking a bookmark from the menu reuses its saved tab and container instead of opening a duplicate.
- Empty folders now say **No bookmarks in this folder**.

<img width="619" height="158" alt="image" src="https://github.com/user-attachments/assets/5350d1ee-dce2-4e00-9b1a-53487cadd0ad" />

## Developer settings

Settings has a new green **Developer** category. It is only built into unpackaged development builds and never appears in packaged releases.

- **Seed a test profile** with tabs, pinned sites, nested bookmark folders, containers, history, and test settings — all at once or one scope at a time.
- **Clear seeded data** removes the fixtures without touching your own bookmarks or history.
- **Runtime metrics** show version, channel, Electron and Chromium versions, memory against the target, memory pressure, live and sleeping tabs, containers, saved session tabs, and the profile path.
- **Dev actions** force a memory saver pass, toggle page DevTools, reload the browser chrome, clear swap archives, and open the profile or swap archive folder.

<img width="1416" height="861" alt="image" src="https://github.com/user-attachments/assets/f30efe8b-7329-425f-beb4-fad7c23fd72e" />

## Interface polish

- Scrollable regions now share one edge fade that appears only while there is more content past it. The tab strip, vertical panels, Settings, history, and downloads pages all use it.
- Pinned sites now match tab and bookmark squares: a bare icon square with no frame until hover, in the collapsed rail, an expanded panel, and a horizontal bar.
- Switching tabs scrolls the tab strip itself when it overflows, even if the sidebar fits, and skips the work when nothing needs to move.
- Container colour on horizontal tabs is now a thin line along the top edge instead of cutting through the favicon.
- Horizontal header bars line up with the gutters of every other panel.

## Chromium 160

Napture's embedded engine is now Chromium 160.

- The embedded Chromium is 160, and the About card and Developer → Runtime metrics show the live Chromium version the running build reports.

## Grimoire Linking

Napture can now pair with a Kindle Scribe running Grimoire and read its notebooks over the link.

- **Settings → Grimoire** is the home for the link: it shows the paired Kindle, opens the Grimoire shelf, and starts pairing.
- Pairing is a one-time 6-digit code: open Grimoire on the Kindle, turn on Link, then enter the code Napture shows.
- The link keeps its pairing across restarts, network changes and DHCP lease moves. A paired Kindle is found by UDP discovery on the LAN, and addresses are re-checked after a move before a move is believed.
- After pairing, every request is HMAC-signed with the pairing key, so a relay cannot tamper with a request without the key.
- The Grimoire shelf is the Kindle's Library as it is on the device: All, Notebooks and Folders, with covers, folders you open, and notebooks as covers.
- A notebook opens on the page, scaled to fit one screen. Pages are rendered on the Kindle only when they are actually read, and a local copy of each page is kept so the shelf works when the Kindle is asleep or away.
- **Live view** opens Share's own Live view page, served by the Kindle and shown in a native view over the shelf, so the page draws and controls itself at the speed and with the controls Share's page has.
- **Add PDF** sends a PDF from Napture to the paired Kindle. The Kindle asks before a computer watches, and the send is streamed and kept below the agent's own upload ceiling.
- The link is sealed with the OS key store where available: this computer's private key and each pairing's key are sealed and never kept in the clear in the settings database.
- There is no relay in the browser. Across networks a rendezvous/relay or a VPN such as Tailscale is required, and that is a server decision, not a browser one.

## Fixes

- Reader Mode no longer breaks YouTube's Save and overflow menus — extraction now reads from an inert copy of the page, leaving the live page untouched.
- Bookmark folder menus stay open while your pointer is inside them and close when it leaves.
- Favicons in bookmark folder menus are limited to safe image sources.
