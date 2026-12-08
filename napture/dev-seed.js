// Test-profile data used by Settings > Developer in unpackaged builds.
//
// Nothing here touches Electron or SQLite: the main process writes the values
// through the same stores the browser uses, and the renderer creates the tabs
// and pins through the normal tab/pin APIs. Keeping the fixtures pure also
// makes them testable without launching a browser.

const SEED_PREFIX = 'dev-seed-';

const DEV_CONTAINERS = [
  { id: 'personal', name: 'Personal', color: '#4f7cff', icon: 'circle' },
  { id: 'work', name: 'Work', color: '#f18e32', icon: 'briefcase' },
  { id: 'dev', name: 'Dev & Testing', color: '#2fc7b5', icon: 'briefcase' },
  { id: 'research', name: 'Research', color: '#9b64e8', icon: 'book' },
  { id: 'banking', name: 'Banking', color: '#48b04f', icon: 'lock' },
  { id: 'shopping', name: 'Shopping', color: '#e75fa8', icon: 'cart' },
  { id: 'school', name: 'School', color: '#e2b339', icon: 'book' },
  { id: 'media', name: 'Media', color: '#e05252', icon: 'star' }
];

const DEV_CONTAINER_SITES = {
  'github.com': 'dev',
  'localhost': 'dev',
  'developer.mozilla.org': 'research',
  'arxiv.org': 'research',
  'docs.google.com': 'work',
  'calendar.google.com': 'work',
  'linear.app': 'work',
  'slack.com': 'work',
  'chase.com': 'banking',
  'paypal.com': 'banking',
  'amazon.com': 'shopping',
  'etsy.com': 'shopping',
  'classroom.google.com': 'school',
  'youtube.com': 'media',
  'open.spotify.com': 'media'
};

// Seed tabs are created lazily (deferred), so a full strip costs no renderer
// processes until a tab is opened. A pin is a normal pinned site that adopts
// the matching seeded tab when one exists.
const DEV_TABS = [
  { url: 'https://news.ycombinator.com/', title: 'Hacker News', containerId: 'personal', pinned: true },
  { url: 'https://napture.xyz/', title: 'Napture — Lightweight Browser for Linux, Windows & macOS', containerId: 'personal' },
  { url: 'https://en.wikipedia.org/wiki/Chromium_(web_browser)', title: 'Chromium (web browser) - Wikipedia', containerId: 'personal' },
  { url: 'napture://history/', title: 'History', containerId: 'personal' },
  { url: 'https://mail.google.com/mail/u/0/#inbox', title: 'Inbox - Gmail', containerId: 'work', pinned: true },
  { url: 'https://calendar.google.com/calendar/u/0/r/week', title: 'Google Calendar — Week', containerId: 'work', pinned: true },
  { url: 'https://linear.app/napture/team/ENG/active', title: 'Active issues · ENG · Napture', containerId: 'work', pinned: true },
  { url: 'https://docs.google.com/document/d/1Q4r9mX2vJ8kLp0sT3wY/edit', title: 'Q4 Roadmap — draft', containerId: 'work' },
  { url: 'https://slack.com/app_redirect?channel=eng-memory', title: '#eng-memory - Napture', containerId: 'work' },
  { url: 'https://github.com/nebuff/Napture/pulls', title: 'Pull requests · nebuff/Napture', containerId: 'dev', pinned: true },
  { url: 'http://localhost:8000/', title: 'Napture Dev Server', containerId: 'dev' },
  { url: 'napture://settings/#containers', title: 'Settings — Containers', containerId: 'dev' },
  { url: 'napture://settings/#memory', title: 'Settings — Memory', containerId: 'dev' },
  { url: 'https://jestjs.io/docs/expect', title: 'Expect · Jest', containerId: 'dev' },
  { url: 'https://developer.chrome.com/docs/devtools/performance', title: 'Performance panel overview | Chrome DevTools', containerId: 'dev' },
  { url: 'https://nodejs.org/api/process.html#processmemoryusage', title: 'process.memoryUsage() | Node.js', containerId: 'dev' },
  { url: 'https://arxiv.org/abs/2307.08691', title: '[2307.08691] FlashAttention-2: Faster Attention with Better Parallelism and Work Partitioning', containerId: 'research' },
  { url: 'https://developer.mozilla.org/en-US/docs/Web/API/Performance/memory', title: 'Performance: memory property - Web APIs | MDN', containerId: 'research' },
  { url: 'https://web.dev/articles/v8-heap-snapshots', title: 'Diagnosing memory leaks with heap snapshots | web.dev', containerId: 'research' },
  { url: 'https://www.chase.com/', title: 'Chase Online', containerId: 'banking' },
  { url: 'https://www.amazon.com/gp/cart/view.html', title: 'Amazon.com Shopping Cart', containerId: 'shopping' },
  { url: 'https://www.youtube.com/', title: 'YouTube', containerId: 'media', pinned: true },
  { url: 'https://www.canva.com/design/DAHdEY6W5VM/L_ljkyY3Xf_KkC5qaYl6eg/edit', title: '5-11 - Photo Collage', containerId: 'school' }
];

// Settings that make the sleep/pressure behaviours easy to watch while the
// seeded strip is open.
const DEV_TEST_SETTINGS = {
  memorySaver: true,
  memoryTarget: 900,
  performanceMode: 'balanced',
  startupMode: 'restore_all',
  folderHoverOpen: true,
  switchToExistingTab: true,
  showFullUrl: true
};

const DEV_HISTORY = [
  ['https://github.com/nebuff/Napture', 'nebuff/Napture: Fast, modern, lightweight desktop web browser', 34, 0],
  ['https://github.com/nebuff/Napture/commits/main', 'Commits · nebuff/Napture', 12, 0],
  ['https://github.com/nebuff/Napture/actions', 'Workflows · nebuff/Napture', 9, 1],
  ['https://www.electronjs.org/docs/latest/tutorial/performance', 'Performance | Electron', 7, 1],
  ['https://www.electronjs.org/docs/latest/api/web-contents', 'webContents | Electron', 11, 2],
  ['https://www.electronjs.org/docs/latest/api/browser-window', 'BrowserWindow | Electron', 9, 3],
  ['https://nodejs.org/api/child_process.html', 'Child process | Node.js', 5, 2],
  ['https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/WeakRef', 'WeakRef - JavaScript | MDN', 6, 2],
  ['https://developer.mozilla.org/en-US/docs/Web/API/Window/localStorage', 'Window: localStorage property - Web APIs | MDN', 8, 4],
  ['https://jestjs.io/docs/mock-functions', 'Mock functions · Jest', 5, 5],
  ['https://jestjs.io/docs/asynchronous', 'Testing asynchronous code · Jest', 3, 5],
  ['https://stackoverflow.com/questions/tagged/electron', 'Newest electron questions - Stack Overflow', 14, 6],
  ['https://news.ycombinator.com/item?id=42345678', 'Show HN: A browser in 40k lines | Hacker News', 3, 1],
  ['https://en.wikipedia.org/wiki/Memory_management', 'Memory management - Wikipedia', 4, 7],
  ['https://www.google.com/search?q=electron+memory+leak+webcontentsview', 'electron memory leak webcontentsview - Google Search', 16, 0],
  ['https://www.google.com/search?q=chromium+tab+discard+heuristics', 'chromium tab discard heuristics - Google Search', 6, 4],
  ['https://linear.app/napture/team/ENG/backlog', 'Backlog · ENG · Napture', 8, 2],
  ['https://mail.google.com/mail/u/0/#inbox', 'Inbox - Gmail', 21, 0],
  ['https://drive.google.com/drive/u/0/recent', 'Google Drive — Recent', 10, 3],
  ['https://www.notion.so/napture/Test-plan-Q4-abc123', 'Test plan Q4 | Notion', 5, 6],
  ['https://www.amazon.com/s?k=usb-c+hub', 'Amazon.com: usb-c hub', 4, 8],
  ['https://www.reddit.com/r/webdev/comments/1abc123/tab_hoarding/', 'Anyone else hoard 100+ tabs? : r/webdev', 7, 9],
  ['https://www.youtube.com/watch?v=abcdefghijk', "Inside Chromium's process model - YouTube", 5, 3],
  ['https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M', 'Focus Flow - playlist by Spotify', 9, 2]
];

const SEED_SCOPES = ['tabs', 'pins', 'bookmarks', 'containers', 'history', 'settings'];

function resolveSeedScopes(scope) {
  const requested = String(scope || 'all').toLowerCase();
  if (requested === 'all') return SEED_SCOPES.slice();
  return SEED_SCOPES.includes(requested) ? [requested] : [];
}

function seedTabId(index) {
  return SEED_PREFIX + 'tab-' + String(index + 1).padStart(2, '0');
}

function hostFavicon(url) {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return 'https://' + parsed.hostname + '/favicon.ico';
  } catch (e) {
    return null;
  }
}

function buildSeedTabs() {
  return DEV_TABS.map((tab, index) => ({
    tabId: seedTabId(index),
    url: tab.url,
    title: tab.title,
    containerId: tab.containerId,
    pinned: !!tab.pinned
  }));
}

function buildSeedPins() {
  return DEV_TABS.filter((tab) => tab.pinned).map((tab) => ({
    title: tab.title,
    url: tab.url,
    favicon: hostFavicon(tab.url),
    containerId: tab.containerId
  }));
}

function buildSeedBookmarksTree(createdAt = Date.now()) {
  let counter = 0;
  const nextId = () => SEED_PREFIX + 'bm-' + String(++counter).padStart(3, '0');
  const stamp = () => createdAt - (counter * 7 * 60 * 1000);

  const link = (title, url) => ({
    id: nextId(),
    type: 'link',
    title,
    url,
    favicon: hostFavicon(url),
    dateAdded: stamp()
  });
  const folder = (title, children, isOpen = false) => ({
    id: nextId(),
    type: 'folder',
    title,
    isOpen,
    children: children || [],
    dateAdded: stamp()
  });

  return [
    folder('Dev seeds', [
      folder('Testing', [
        link('Napture test suite', 'https://github.com/nebuff/Napture/tree/main/tests'),
        link('Jest — Getting started', 'https://jestjs.io/docs/getting-started'),
        link('Electron WebContents API', 'https://www.electronjs.org/docs/latest/api/web-contents'),
        folder('Memory management', [
          link('Memory Saver in Chrome', 'https://blog.chromium.org/2022/12/memory-saver-more-browsers-faster.html'),
          link('Node process.memoryUsage()', 'https://nodejs.org/api/process.html'),
          link('app.getAppMetrics() | Electron', 'https://www.electronjs.org/docs/latest/api/app#appgetappmetrics'),
          folder('Regression fixtures', [
            link('Issue #115 — session flush after sleep', 'https://github.com/nebuff/Napture/issues/115'),
            link('tab-sleeper tests', 'https://github.com/nebuff/Napture/blob/main/tests/tab-sleeper.test.js'),
            link('memory-manager tests', 'https://github.com/nebuff/Napture/blob/main/tests/memory-manager.test.js')
          ])
        ], true),
        folder('Containers', [
          link('Cookie Store API | MDN', 'https://developer.mozilla.org/en-US/docs/Web/API/Cookie_Store_API'),
          link('Electron session partitions', 'https://www.electronjs.org/docs/latest/api/session'),
          folder('Empty fixture', [])
        ], true)
      ], true),
      folder('Work', [
        folder('Q4 planning', [
          link('Q4 roadmap notes', 'https://docs.google.com/document/d/1Q4planningNotes/edit'),
          link('Headcount sheet', 'https://docs.google.com/spreadsheets/d/1headcountSheet/edit')
        ], true),
        folder('Inbox', []),
        link('Team handbook', 'https://docs.google.com/document/d/1teamHandbook/edit')
      ], true),
      folder('Reading list', [
        folder('Papers', [
          link('FlashAttention-2 (arXiv)', 'https://arxiv.org/abs/2307.08691'),
          link('Efficient memory management (arXiv)', 'https://arxiv.org/abs/2405.01234')
        ]),
        folder('Articles', [
          link('V8 heap snapshots', 'https://web.dev/articles/v8-heap-snapshots'),
          link('A guide to React rendering', 'https://blog.isquaredsoftware.com/2020/05/blogged-answers-a-mostly-complete-guide-to-react-rendering-behavior/')
        ])
      ]),
      folder('Archive', [
        folder('2025', [
          folder('Q1', [
            folder('Old projects', [
              link('Prototype window tabs', 'https://github.com/nebuff/Napture/blob/main/scripts/prototype-window-tab.js'),
              link('Widevine smoke test', 'https://github.com/nebuff/Napture/blob/main/scripts/smoke-ecs-widevine.js')
            ])
          ])
        ])
      ])
    ], true)
  ];
}

function buildSeedHistory(now = Date.now()) {
  const hour = 60 * 60 * 1000;
  const day = 24 * hour;
  return DEV_HISTORY.map(([url, title, visits, daysAgo], index) => ({
    url,
    title,
    visitCount: visits,
    favicon: hostFavicon(url),
    timestamp: now - (daysAgo * day) - ((index * 37) % (12 * 60)) * 60 * 1000
  }));
}

function isSeedNode(node) {
  return !!node && typeof node.id === 'string' && node.id.indexOf(SEED_PREFIX) === 0;
}

// Drops every node this module generated, leaving user bookmarks and user
// folders (even if removing a seed sibling left one empty) untouched.
function stripSeedBookmarks(list) {
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const node of list) {
    if (!node || isSeedNode(node)) continue;
    if (node.type === 'folder' && Array.isArray(node.children)) {
      out.push({ ...node, children: stripSeedBookmarks(node.children) });
    } else {
      out.push(node);
    }
  }
  return out;
}

// Seed folders are deterministic, so merging strips any previous seed run
// before appending. Pressing "Seed everything" twice cannot duplicate folders
// or bookmarks.
function mergeSeedBookmarks(existing, createdAt = Date.now()) {
  return stripSeedBookmarks(existing).concat(buildSeedBookmarksTree(createdAt));
}

function countBookmarkLinks(list) {
  let count = 0;
  const walk = (nodes) => {
    if (!Array.isArray(nodes)) return;
    for (const node of nodes) {
      if (!node) continue;
      if (node.type === 'folder') walk(node.children);
      else if (node.url) count += 1;
    }
  };
  walk(list);
  return count;
}

function countBookmarkFolders(list) {
  let count = 0;
  const walk = (nodes) => {
    if (!Array.isArray(nodes)) return;
    for (const node of nodes) {
      if (!node) continue;
      if (node.type === 'folder') {
        count += 1;
        walk(node.children);
      }
    }
  };
  walk(list);
  return count;
}

module.exports = {
  SEED_PREFIX,
  SEED_SCOPES,
  DEV_CONTAINERS,
  DEV_CONTAINER_SITES,
  DEV_TABS,
  DEV_TEST_SETTINGS,
  resolveSeedScopes,
  buildSeedTabs,
  buildSeedPins,
  buildSeedBookmarksTree,
  buildSeedHistory,
  stripSeedBookmarks,
  mergeSeedBookmarks,
  countBookmarkLinks,
  countBookmarkFolders
};
