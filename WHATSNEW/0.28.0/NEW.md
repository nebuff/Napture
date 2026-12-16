## Glance

<img width="1864" height="1033" alt="image" src="https://github.com/user-attachments/assets/9844fce9-5de8-4181-9987-917a19c02e86" />


Links that used to open a popup card inside the window now open in a glance. A glance is a small window over the page with its own header: favicon, title, address with a lock, and a close button.

- Shift+click a link, or pick "Open in Glance" from the link menu, to open it in a glance.
- Escape, the close button, or a click outside closes the glance and gives focus back to the page.
- A glance opens from the link you click, grows to 80% of the page width, and sits in the center. It stays inside the browser window.
- Payment windows that need real window buttons still open in a real window.
- Inside a sidebar site, a glance shows a small control pill in the sidebar header to open it in a tab or close it.

## Sidebar sites and collapse

Custom Links can now open a site in a sidebar. The page sits beside the page area on the left or right.

- Pick "Open in sidebar" on a Custom Link. Closing the sidebar keeps the page loaded, and opening the same link again shows the page as you left it.
- The sidebar has a toolbar with Back, Forward and Reload. Drag its edge to resize it, or double-click the edge to reset the width. Napture remembers the width.
- A new Panel Collapse widget collapses or expands a vertical panel. A collapsed panel becomes a slim strip.

## First-run setup

Setup has a new look. It now runs in one centered column and opens with a "Meet Napture" welcome.

- There are six steps: Welcome, Panels and widgets, Search engine, Experience, Import, Finish.
- Each choice is a card with a short description.
- The search engine step lists DuckDuckGo, Brave Search, Ecosia, Google and Microsoft Bing with their icons and what each one does with your searches.
- Back and Next sit in one footer, with dots that show where you are.

## Menus and pages

History, Downloads, permissions and the address bar menus now use the new design.

- The History page, Downloads page, permission prompts and address bar menus have a new layout.
- Download controls in the Downloads popup keep the menu open while they work.
- You can drag a finished download out of the Downloads popup or the Downloads page.
- Light favicons in menu rows now sit on a dark plate in the light theme, same as tabs.

## Popup windows

Popup windows now look like a mini Napture. A slim toolbar sits at the top, and the page sits on the dynamic background.

- The toolbar has Back, Forward and Reload.
- The site link bar shows the real domain and has the secure site button.
- The background around the page follows the Napture theme.

## Security

- Messages for a glance page now go only to the page they are meant for, even after the glance opens another page.
- History and bookmark icons now only load safe icon addresses, and the popup page has a stricter security policy.
- Local and data pages can no longer get permissions without a prompt.
- Removing an extension now works only for extensions that are installed.
- A glance page now gets only the site address of the page that opened it, not the full address.
- Internal pages now use stricter security headers, and the keyboard shortcuts page has a content policy.
- Saved tab archives now stay inside the archive folder.
- Extension icons now load only safe images from inside the extension folder.
- Secondary windows and overlays now get only the controls they need, and cannot go to another page or open popups.

## Fixes

- Sign-in and SSO popups used to end on a blank screen after login in a glance. They now open in a normal window, and the redirect works.
- The background of the mini Napture popup window no longer flickers or distorts while you move or resize the window, including on Windows and KDE.
- The warning before opening a download now uses the real file path and type, and covers more dangerous file types.
- The new tab page search box shows suggestions again.
- Active widgets in the top bar stay in one row, up to five icons.
- Clicking a media control in the Active Widgets card no longer closes it, and the card updates right away.
- The Active Widgets menu no longer flickers when you use the multimedia widget controls, such as skipping to the previous or next song.
- Bookmark drag and drop works inside open folder menus. You can reorder a bookmark or move it out of a folder.
- Full width tabs and bookmarks show as icons in a narrow rail.
- The Grimoire page uses the same blurred panel as other system pages.
- Vertical panels lost the extra space at the top and the fade on the right side of a long tab list. Bottom widget buttons line up with the icon only tabs.
- An empty Pinned section is hidden, along with its dividers.
- The container picker no longer resets the panel state when it opens.
- Focus rings in the rail are no longer cut off.
- Napture now uses Electron 46.0.0-beta.3 and Chromium 160.0.8195.20.
