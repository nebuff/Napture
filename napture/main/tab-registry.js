// Tab state shared by the main process. Kept in its own module so window and
// IPC modules can read the tab maps without importing main.js.
const tabViews = new Map(); // tabId -> WebContentsView
const tabContainers = new Map(); // tabId -> container id (none = default session)
const tabFavicons = new Map(); // tabId -> last favicon URL seen (for cross-window UI)
const tabThemeColors = new Map(); // tabId -> last auto-detected dynamic-background colour (null = none)

module.exports = {
  tabViews,
  tabContainers,
  tabFavicons,
  tabThemeColors
};
