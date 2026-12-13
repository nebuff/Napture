// First-run tour of the browser window.
//
// Setup ends on a fresh window with no tour of its own, so a profile that just
// finished setup queues this tour with `tourPending`. The tour is a transparent
// overlay above the window: the page data block carries the step copy, the page
// script reads it with JSON.parse, and the policy comes from
// internal-page-csp.js like every other internal page. The main process opens
// the page or panel a step talks about, measures the target and tells the
// overlay where to cut its hole. A target that is missing, hidden or off screen
// leaves the card in the centre instead.
//
// The pure helpers here are exported so the first-run rules, the completion
// flag and the page build can be tested without Electron.

const { cspMeta, filePageCsp } = require('./internal-page-csp');
const { getSharedThemeCss } = require('./src/components/shared-ui');
const elements = require('./src/components/elements');

const TOUR_COMPLETE_KEY = 'tourComplete';
const TOUR_PENDING_KEY = 'tourPending';

// The order is the order the user sees: the bar, tabs, the new tab page, the
// downloads and history popups, then a real page and its three-dot menu.
const TOUR_STEPS = [
  {
    id: 'address',
    title: 'Start in the address bar',
    body: 'Type a search or a full address here. Napture works out which one it is, and suggestions come from your own history first.',
    scope: 'chrome',
    selectors: ['#address-container'],
    prepare: null
  },
  {
    id: 'tabs',
    title: 'Your tabs live here',
    body: 'Open a tab with the + button, close one with its ×, and drag a tab to move it. Every tab keeps its own history.',
    scope: 'chrome',
    selectors: ['#tabs-container', '.tabs-section'],
    prepare: null
  },
  {
    id: 'new-tab',
    title: 'The new tab page',
    body: 'A quiet place to start: search, or type an address. Your bookmarks sit in the panel beside it, one click from any page.',
    scope: 'tab',
    selectors: ['#sc', '#si'],
    prepare: 'welcome'
  },
  {
    id: 'downloads',
    title: 'Downloads',
    body: 'The download button opens your recent downloads from any page. Progress for active downloads shows here while files arrive.',
    scope: 'chrome',
    selectors: ['[data-widget-id="downloads-btn"]', '#downloads-btn', '#toolbar-downloads-btn'],
    prepare: 'downloads',
    // The downloads popup opens beside the widget on the left of the window,
    // so the card sits at the far right instead of under it.
    placement: 'bottom-right'
  },
  {
    id: 'history',
    title: 'History',
    body: 'History opens right beside it. Recent visits appear here, with shortcuts to the full history page and clearing recent entries.',
    scope: 'chrome',
    selectors: ['[data-widget-id="history-btn"]', '#history-btn', '#toolbar-history-btn'],
    prepare: 'history',
    // The history popup opens in the same spot as downloads; keep the card clear.
    placement: 'bottom-right'
  },
  {
    id: 'site',
    title: 'The page menu',
    body: 'This is napture.xyz. On a real page, the three-dot button at the end of the address bar opens page actions: Dynamic Background, Move to Container, Mute Tab, Copy Page Address, Zoom, View Source and Save Page As.',
    scope: 'chrome',
    selectors: ['#page-actions-btn'],
    prepare: 'site',
    // Keep the card out of the top-right menu's way and off the address bar.
    placement: 'bottom-left'
  }
];

const LABELS = {
  next: 'Next',
  done: 'Done',
  back: 'Back',
  skip: 'Skip tour',
  close: 'Close the tour'
};

// `tourPending` is written once, when setup saves its choices, so an existing
// profile that updates Napture never starts the tour. A URL the app was opened
// with means the user came to browse, not to take a tour.
function shouldStartTour(input) {
  const flags = input && typeof input === 'object' ? input : {};
  if (flags.openedWithUrl === true) return false;
  if (flags.tourComplete === true) return false;
  return flags.tourPending === true;
}

// Finishing and skipping both count as seen: the tour must not come back on the
// next launch, and the save button in Settings can start it again on purpose.
function markTourSeen(setSetting) {
  if (typeof setSetting !== 'function') return false;
  try { setSetting(TOUR_COMPLETE_KEY, true); } catch (e) {}
  try { setSetting(TOUR_PENDING_KEY, false); } catch (e) {}
  return true;
}

// `<` can close the data block early, so it travels as an escape. The page
// script parses the text back into an object; no step copy is ever built into
// HTML.
function serializePageData(data) {
  return JSON.stringify(data).replace(/</g, '\\u003c');
}

function buildTourPage() {
  const data = {
    steps: TOUR_STEPS.map((step) => ({
      id: step.id,
      title: step.title,
      body: step.body,
      placement: step.placement || null
    })),
    labels: LABELS
  };
  const payload = serializePageData(data);

  return `<!DOCTYPE html>
<html lang="en" data-nb-surface="chrome">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  ${cspMeta(filePageCsp())}
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=Outfit:wght@400;500;600;700&display=swap" rel="stylesheet">
  <title>Tour</title>
  <style>
    /* Tokens, reset and component library: napture/styles/design-system.css */
    ${getSharedThemeCss()}

    /* The page is an overlay, not a window: only the shade, the ring and the
       card paint, so the browser stays visible through the hole. */
    :root { color-scheme: dark; }
    * { box-sizing: border-box; }
    html, body {
      margin: 0;
      height: 100%;
      background: transparent;
      overflow: hidden;
    }
    body {
      color: var(--nb-text-primary);
      font-family: var(--nb-font-sans);
      font-size: var(--nb-text-base);
      line-height: var(--nb-leading-normal);
      user-select: none;
      -webkit-font-smoothing: antialiased;
    }
    [hidden] { display: none !important; }

    .tour-shade {
      position: fixed;
      background: color-mix(in srgb, var(--nb-bg-app) 74%, transparent);
      transition: top var(--nb-duration-base) var(--nb-ease-standard),
        left var(--nb-duration-base) var(--nb-ease-standard),
        width var(--nb-duration-base) var(--nb-ease-standard),
        height var(--nb-duration-base) var(--nb-ease-standard);
      pointer-events: none;
    }
    .tour-ring {
      position: fixed;
      border: 1.5px solid var(--nb-accent);
      border-radius: var(--nb-radius-xl);
      box-shadow: 0 0 0 4px var(--nb-accent-soft), 0 0 28px var(--nb-accent-glow);
      transition: top var(--nb-duration-base) var(--nb-ease-standard),
        left var(--nb-duration-base) var(--nb-ease-standard),
        width var(--nb-duration-base) var(--nb-ease-standard),
        height var(--nb-duration-base) var(--nb-ease-standard);
      pointer-events: none;
    }

    /* The card is a normal .nb-card on the design system, positioned next to
       the target. It keeps the wizard's kicker/title/body rhythm. */
    .tour-card {
      position: fixed;
      width: min(348px, calc(100vw - 32px));
      padding: var(--nb-space-5);
      display: flex;
      flex-direction: column;
      gap: var(--nb-space-3);
      background: var(--nb-popup-glass);
      border: 1px solid var(--nb-popup-border);
      box-shadow: var(--nb-shadow-lg);
      backdrop-filter: blur(20px) saturate(150%);
      -webkit-backdrop-filter: blur(20px) saturate(150%);
      animation: tour-card-in var(--nb-duration-moderate) var(--nb-ease-out);
    }
    /* The overlay document is transparent, so the plain blur has almost no
       colour to sample. alpha-safe-blur.js installs the filter and class that
       make the card blur the browser behind it, like the app's menus. */
    html.nb-alpha-blur .tour-card {
      backdrop-filter: url(#nb-alpha-safe-blur) saturate(150%);
      -webkit-backdrop-filter: url(#nb-alpha-safe-blur) saturate(150%);
    }
    @keyframes tour-card-in {
      from { opacity: 0; transform: translateY(6px); }
      to { opacity: 1; transform: translateY(0); }
    }
    .tour-card__head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: var(--nb-space-3);
    }
    .tour-count {
      margin: 0;
      font-size: var(--nb-text-2xs);
      font-weight: var(--nb-weight-bold);
      letter-spacing: var(--nb-tracking-wide);
      text-transform: uppercase;
      color: var(--nb-accent);
    }
    .tour-title {
      margin: 0;
      font-family: var(--nb-font-display);
      font-size: var(--nb-text-lg);
      font-weight: var(--nb-weight-semibold);
      line-height: var(--nb-leading-tight);
      letter-spacing: var(--nb-tracking-tight);
    }
    .tour-body {
      margin: 0;
      color: var(--nb-text-secondary);
      font-size: var(--nb-text-sm);
      line-height: var(--nb-leading-relaxed);
    }
    .tour-actions {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: var(--nb-space-3);
      margin-top: var(--nb-space-1);
    }
    .tour-actions__end { display: flex; align-items: center; gap: var(--nb-space-2); }
  </style>
</head>
<body>
  <div class="tour-shade" id="shade-top"></div>
  <div class="tour-shade" id="shade-bottom"></div>
  <div class="tour-shade" id="shade-left"></div>
  <div class="tour-shade" id="shade-right"></div>
  <div class="tour-ring" id="ring" hidden></div>

  <section class="nb-card tour-card" id="card" role="dialog" aria-modal="true" aria-labelledby="tour-title">
    <header class="tour-card__head">
      <p class="tour-count" id="tour-count">1 of ${TOUR_STEPS.length}</p>
      ${elements.iconButton({ icon: 'x', label: LABELS.close, title: LABELS.close, id: 'tour-close' })}
    </header>
    <h2 class="tour-title" id="tour-title"></h2>
    <p class="tour-body" id="tour-body"></p>
    <footer class="tour-actions">
      ${elements.button({ label: LABELS.skip, variant: 'ghost', size: 'sm', id: 'tour-skip' })}
      <div class="tour-actions__end">
        ${elements.button({ label: LABELS.back, variant: 'ghost', size: 'sm', id: 'tour-back' })}
        ${elements.button({ label: LABELS.next, variant: 'primary', size: 'sm', id: 'tour-next' })}
      </div>
    </footer>
  </section>

<script type="application/json" id="page-data">${payload}</script>
<script src="alpha-safe-blur.js"></script>
<script src="tour-page.js"></script>
</body>
</html>`;
}

// The overlay page asks the main process for the next target; the replay button
// in Settings asks for the tour from the start.
function registerTourIpc({ ipcMain, replay }) {
  if (!ipcMain || typeof ipcMain.handle !== 'function') return false;
  ipcMain.handle('tour:replay', () => {
    if (typeof replay !== 'function') return false;
    return replay();
  });
  return true;
}

module.exports = {
  TOUR_STEPS,
  TOUR_COMPLETE_KEY,
  TOUR_PENDING_KEY,
  LABELS,
  shouldStartTour,
  markTourSeen,
  serializePageData,
  buildTourPage,
  registerTourIpc
};
