// Fallback dynamic-background tint for the browser's own system pages.
//
// The chrome and system pages prefer the verified window material. When the
// material is unavailable, a system page (Settings, History, Downloads,
// Grimoire, About) has no page tone of its own, so it asks the main process
// which tone its window last showed. The most recent website tab wins, which
// keeps the original dynamic background continuous while a utility page is in
// front.
//
// The helpers are pure so the IPC layer and the tests agree on the result.

const { buildSitePalette, resolveDynamicBackgroundColor } = require('./site-palette');

const SYSTEM_PAGE_HOSTS = new Set(['settings', 'history', 'downloads', 'grimoire', 'about']);

/** True for the full-page system surfaces that inherit the window's tint. */
function isSystemPageUrl(url) {
  if (!url) return false;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'napture:') return false;
    return SYSTEM_PAGE_HOSTS.has((parsed.hostname || '').toLowerCase());
  } catch (e) {
    return false;
  }
}

/**
 * Resolve the fallback tint from a window's tabs ordered most-recently-used
 * first. Entries are `{ url, internal, tone }`. A missing URL means the tab's
 * view is gone (asleep) or still starting; report "unknown" instead of falling
 * back to an older, stale website.
 *
 * @param {Array<{ url?: string, internal?: boolean, tone?: string|null }>} entries
 * @returns {string|null}
 */
function pickWindowTint(entries) {
  const list = Array.isArray(entries) ? entries : [];
  for (const entry of list) {
    if (!entry) continue;
    if (!entry.url) return null;
    if (entry.internal) continue;
    return entry.tone || null;
  }
  return null;
}

/**
 * The payload a system page consumes. `color` is a `#rrggbb` tone or null;
 * `isLight` tells the page to turn on the design system's light tokens.
 *
 * @param {string|null} color
 * @param {boolean} dynamicEnabled
 * @param {boolean|string|object} [forceDarkMode] Force Dark Mode state
 * @returns {{ enabled: boolean, color: string|null, isLight: boolean }}
 */
function buildTintPayload(color, dynamicEnabled, forceDarkMode) {
  if (dynamicEnabled === false) return { enabled: false, color: null, isLight: false };
  const effectiveColor = color
    ? resolveDynamicBackgroundColor(color, forceDarkMode)
    : color;
  const palette = effectiveColor ? buildSitePalette(effectiveColor) : null;
  return {
    enabled: true,
    color: palette ? effectiveColor : null,
    isLight: !!(palette && palette.isLight)
  };
}

module.exports = {
  isSystemPageUrl,
  pickWindowTint,
  buildTintPayload
};
