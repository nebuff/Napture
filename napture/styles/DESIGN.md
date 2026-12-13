# Napture Design System

The single definition of every visual element in Napture. Chrome UI, settings,
history, downloads, the updater window and every future surface are built from
this file set:

| File | Role |
| --- | --- |
| `design-system.css` | **The only stylesheet that defines visual values.** Tokens + components + utilities. |
| `design-tokens.js` | The JavaScript mirror, for native APIs and main-process overlays. |
| `themes.css` | Legacy `.napture-*` compatibility layer. Imports the system; defines no tokens. |

**Rules**

1. Never write a raw colour, radius, shadow, duration or z-index. Use a token.
2. Never restyle a control that already exists here. Compose the component.
3. New shared components go in `design-system.css` under the matching section,
   named `nb-<component>`, and are added to this document in the same change.
4. `tests/browser/design-system.test.js` enforces CSS/JS token parity, required
   component coverage, and that every generated page loads the system.

---

## 1. Surfaces and theming

Tokens resolve differently per **surface**, because translucency only makes
sense over a desktop wallpaper, not over a document.

| Scope | How to opt in | Use for |
| --- | --- | --- |
| Chrome | `<html data-nb-surface="chrome">` (default) | The browser shell: header, sidebar, omnibar, menus, overlays. Translucent surfaces. |
| Page | `<html data-nb-surface="page">` | Full-page documents: settings, history, downloads. Solid surfaces. |

**Light theme** — any of these selectors works; they are equivalent:

```html
<html data-nb-theme="light">
<body class="has-light-theme">
```

The application toggles `body.has-light-theme`; use that in chrome UI and
`data-nb-theme` in standalone pages. Both are wired to the same token overrides.

**Legacy variable names** (`--bg-hover`, `--text-primary`, `--popup-bg`,
`--sidebar-width`, …) are aliased to the canonical tokens at the end of the
token layer. Old CSS keeps working; new CSS must use `--nb-*`.

---

## 2. Tokens

### 2.1 Colour primitives

Never use these directly — they exist only to build semantic tokens.

| Token | Value | Notes |
| --- | --- | --- |
| `--nb-indigo-200` … `--nb-indigo-800` | `#c7ccff` → `#3a47b8` | Brand ramp |
| `--nb-slate-950` … `--nb-slate-050` | `#0b0c11` → `#e6e9f5` | Neutral ramp |
| `--nb-green-500/600`, `--nb-amber-500`, `--nb-red-500/600` | | Status hues |
| `--nb-cyan-400`, `--nb-purple-400`, `--nb-pink-400` | | Accents/gradients |
| `--nb-alpha-02` … `--nb-alpha-20` | `rgba(255,255,255,.02–.20)` | Overlays; flip to black alphas in light theme |

### 2.2 Backgrounds

| Token | Chrome (dark) | Use for |
| --- | --- | --- |
| `--nb-bg-app` | `#0b0c11` | App canvas |
| `--nb-bg-frame` | `rgba(18,19,26,.76)` | Window frame / mica layer |
| `--nb-bg-sidebar` | `rgba(18,19,26,.65)` | Sidebar panel |
| `--nb-bg-surface` | `rgba(18,19,26,.94)` | Solid surface |
| `--nb-bg-glass` | `rgba(26,27,38,.88)` | Frosted menus/popovers |
| `--nb-bg-glass-solid` | `rgba(20,21,30,.90)` | Modals |
| `--nb-bg-panel` | `rgba(23,23,32,.75)` | Docked sidebar panels |
| `--nb-bg-panel-solid` | `#171720` | Panel fallback |
| `--nb-bg-elevated` | `rgba(18,19,26,.85)` | Raised card |
| `--nb-bg-card` | `rgba(18,19,26,.60)` | Card fill |
| `--nb-bg-input` | `#12131a` | Solid input fill |
| `--nb-bg-input-soft` | `rgba(255,255,255,.06)` | Inputs over chrome |
| `--nb-bg-hover` | `rgba(42,43,54,.65)` | Hover |
| `--nb-bg-active` | `rgba(32,33,42,.65)` | Selected/active |
| `--nb-bg-selected` | `rgba(127,140,255,.18)` | Accent selection |
| `--nb-bg-scrim` | `rgba(10,11,14,.85)` | Modal overlay |

Page-scope documents (`data-nb-surface="page"`) resolve `--nb-bg-app` to
`--nb-slate-850` (`#12131a`): the same opaque neutral canvas the new tab shows
over the chrome. Settings, History, Downloads, Grimoire and the neutral menu
surfaces therefore share one background. Popup windows that are their own
shell (onboarding, updater, importer, What's New) keep their gradient surface.

With the verified window material active, `html.has-window-material` drops that
opaque canvas so the blurred chrome behind the view shows through. Cards, lists
and inputs in the page switch to the glass tokens and get their own
`backdrop-filter`; the frame tint is slightly darker (`0.76` alpha) so the
surface stays readable.

Chromium samples a transparent backdrop root after alpha premultiplication, so
a plain `blur()` leaves the content behind a menu sharp on these pages.
`napture/alpha-safe-blur.js` installs an SVG filter that un-premultiplies the
backdrop before blurring, then marks `<html class="nb-alpha-blur">`. Menus
upgrade to `backdrop-filter: url(#nb-alpha-safe-blur) saturate(150%)` only when
that class is present, so any document without the script keeps the plain blur
as a fallback. The script is included in the chrome shell, generated system
pages and the menu overlay documents. Without the material, these system pages (Settings,
History, Downloads, Grimoire and About) fall back to the last website tone their
window showed (via `system-page-theme`): the page sets `--nb-bg-app` inline and
the chrome keeps the same tone, so the original tint stays continuous while a
utility page is in front. A new tab resets both to the neutral canvas.

Popup surfaces get their own group because they are tinted from the page that
is currently on screen (`napture/site-palette.js`):

| Token | Use for |
| --- | --- |
| `--nb-popup-bg` | Opaque popup fill (labels, chips, editor bar) |
| `--nb-popup-glass` | Translucent menu, popover and tooltip fill |
| `--nb-popup-border` | Popup outline |
| `--nb-popup-hover` / `--nb-popup-active` | Row hover / expanded row |
| `--nb-popup-divider` | Separator line |
| `--nb-popup-text` / `--nb-popup-text-muted` | Label / metadata |
| `--nb-popup-icon` / `--nb-popup-accent` | Leading icon / hover accent |
| `--nb-popup-shadow` | Disabled: the glass menu skin has no drop shadow |

The renderer writes the palette onto `<html>` and `<body>` so it also wins over
the light-theme token block; a page with no tone leaves the neutral fallbacks
above in place.

### 2.3 Text

| Token | Use for |
| --- | --- |
| `--nb-text-primary` | Titles, active labels |
| `--nb-text-secondary` | Body copy, inactive labels |
| `--nb-text-muted` | Metadata, hints, placeholders |
| `--nb-text-disabled` | Disabled controls |
| `--nb-text-on-accent` | Text on `--nb-accent` fills |
| `--nb-text-link` | Links |

### 2.4 Borders, accent, status

| Token | Use for |
| --- | --- |
| `--nb-border-subtle` | Section separators, quiet outlines |
| `--nb-border` | Default control outline, popup border |
| `--nb-border-strong` | Hover outline |
| `--nb-border-focus` | Focus ring colour |
| `--nb-border-input` | Input outline |
| `--nb-accent` / `-hover` / `-active` | Brand actions |
| `--nb-accent-soft` / `-softer` | Tinted backgrounds |
| `--nb-accent-ring` / `-glow` | Focus ring, glow |
| `--nb-success` / `-hover` / `-soft` | Confirmation |
| `--nb-warning` / `-soft` | Caution |
| `--nb-danger` / `-hover` / `-soft` | Destructive |
| `--nb-info` / `-soft` | Informational |

### 2.5 Typography

| Token | Value |
| --- | --- |
| `--nb-font-sans` | Inter → Outfit → system |
| `--nb-font-display` | Outfit → Inter → system |
| `--nb-font-mono` | JetBrains Mono → SF Mono → Consolas |
| `--nb-text-2xs` … `--nb-text-3xl` | 10 / 11 / 12 / 13 / 14 / 16 / 20 / 24 / 30px |
| `--nb-weight-regular/medium/semibold/bold` | 400 / 500 / 600 / 700 |
| `--nb-leading-tight/normal/relaxed` | 1.2 / 1.5 / 1.65 |
| `--nb-tracking-tight/wide` | -0.01em / 0.05em |

Sizes are semantic: **13px is the base** for UI text. Titles 16–20px, metadata
10–12px. Never use a size outside the scale.

### 2.6 Spacing (4px grid)

`--nb-space-0` … `--nb-space-12` =
0, 2, 4, 6, 8, 10, 12, 16, 20, 24, 32, 40, 48px.

Common pairings: control padding `4/6`, card padding `16/20`, section gap `24`.

### 2.7 Radius

| Token | Value | Use |
| --- | --- | --- |
| `--nb-radius-xs` | 4px | Badges, keycaps, tiny icons |
| `--nb-radius-sm` | 6px | Menu items, chips |
| `--nb-radius-md` | 8px | Buttons, inputs, list rows |
| `--nb-radius-lg` | 10px | Menus, popovers, large buttons |
| `--nb-radius-xl` | 12px | Cards, address bar, viewport |
| `--nb-radius-2xl` | 14px | Panels |
| `--nb-radius-3xl` | 16px | Modals, panels |
| `--nb-radius-full` | 9999px | Pills, switches, avatars |

### 2.8 Elevation

`--nb-shadow-xs` (control) → `-sm` (card) → `-md` (raised) → `-lg` (panel) →
`-popup` (floating menu/modal) → `-glow` (accent emphasis).
Also `--nb-shadow-inset-top` (glass highlight) and `--nb-shadow-focus`.

### 2.9 Motion

| Token | Value |
| --- | --- |
| `--nb-duration-instant` | 80ms — press feedback |
| `--nb-duration-fast` | 120ms — hover/colour |
| `--nb-duration-base` | 160ms — toggles |
| `--nb-duration-moderate` | 220ms — popovers |
| `--nb-duration-slow` | 320ms — panels |
| `--nb-ease-standard` | `cubic-bezier(.2,0,0,1)` |
| `--nb-ease-out` | `cubic-bezier(.16,1,.3,1)` — entrances |
| `--nb-ease-spring` | `cubic-bezier(.34,1.56,.64,1)` — thumbs |
| `--nb-transition-colors` | bg + border + colour at fast |
| `--nb-transition-transform` | transform at base |

All animation is disabled under `prefers-reduced-motion`.

**Interaction motion.** Controls behave like physical objects: buttons change
fill and outline on hover, then squash to 96% and spring back on press; icon
buttons pop to 106% and compress to 90%; switches stretch their thumb while
pressed; checkboxes and radios pop when checked; interactive cards lift 2px and
their `.is-selected` state springs in; nav rows and list rows slide 2px toward the
pointer. The squash uses `--nb-duration-instant` so pressed feedback is
immediate, while release uses `--nb-ease-spring`. Highlighted button variants do
not glow or rise on hover. These rules live in the component definitions, never
in a page stylesheet.

### 2.10 Layering

`--nb-z-content` 1 · `--nb-z-sticky` 10 · `--nb-z-sidebar` 100 ·
`--nb-z-header` 1000 · `--nb-z-dropdown` 5000 · `--nb-z-popover` 9000 ·
`--nb-z-overlay` 9999 · `--nb-z-modal` 99999 · `--nb-z-toast` 999999.

Never invent a z-index; pick the layer.

### 2.11 Layout and control sizing

| Token | Value |
| --- | --- |
| `--nb-sidebar-width` | 240px |
| `--nb-header-height` | 48px |
| `--nb-panel-width` | 240px |
| `--nb-page-max-width` | 1040px |
| `--nb-viewport-radius` | 12px |
| `--nb-viewport-gap` | 12px |
| `--nb-control-xs/sm/md/lg/xl` | 22 / 28 / 32 / 36 / 40px |
| `--nb-icon-xs/sm/md/lg` | 12 / 14 / 16 / 20px |
| `--nb-blur-sm/md/lg` | 12 / 20 / 28px blur, saturated |

---

## 3. Layout elements

| Class | Element | Notes |
| --- | --- | --- |
| `.nb-app` | Root column | 100vw × 100vh, no scroll |
| `.nb-shell` | Horizontal split | Sidebar + main |
| `.nb-sidebar` | Vertical sidebar | Fixed width, 1px right border |
| `.nb-main` | Content column | `min-width: 0` to allow truncation |
| `.nb-page` | Standalone page | 100vh column |
| `.nb-page__scroll` | Page scroll region | 24/32px padding |
| `.nb-content` | Centered column | max `--nb-page-max-width` |
| `.nb-toolbar` | Draggable header row | Children are `no-drag` automatically |

---

## 4. Components

### 4.1 Button — `.nb-btn`

```html
<button class="nb-btn">Secondary</button>
<button class="nb-btn nb-btn--primary">Save</button>
<button class="nb-btn nb-btn--ghost">Cancel</button>
<button class="nb-btn nb-btn--danger">Delete</button>
<button class="nb-btn nb-btn--primary nb-btn--sm">Small</button>
<button class="nb-btn nb-btn--primary nb-btn--lg">Large</button>
<button class="nb-btn nb-btn--icon" aria-label="Close">…</button>
<button class="nb-btn nb-btn--primary nb-btn--block">Full width</button>
<button class="nb-btn nb-btn--primary is-loading">Saving</button>
```

Variants: `--primary`, `--secondary` (default look), `--ghost`, `--danger`,
`--success`. Sizes: `--sm`, `--lg`. Shapes: `--icon`, `--block`, `--rounded`.
States: `:hover` (fill + outline change, no lift), `:active` (squash to .96),
`:focus-visible` (accent ring), `[disabled]`, `.is-loading`, `.is-active`.

Height is driven by `--nb-btn-height`; do not set `height` directly.

### 4.2 Icon button — `.nb-icon-btn`

Chrome toolbars and hover-revealed row actions. Square, transparent, accent on
hover, `scale(.92)` on press, 30% opacity when disabled.

```html
<button class="nb-icon-btn" aria-label="Reload"><svg …></svg></button>
<button class="nb-icon-btn is-active" aria-label="Pinned">…</button>
```

### 4.3 Inputs — `.nb-input` `.nb-textarea` `.nb-select`

```html
<div class="nb-field">
  <label class="nb-label" for="home">Home page</label>
  <input class="nb-input" id="home" placeholder="napture://welcome">
  <span class="nb-hint">Opened on every new tab.</span>
</div>
```

States: `:hover` (stronger border), `:focus` (accent border + 3px ring +
solid fill), `[disabled]`, `.is-invalid` (danger border/ring).
`<select>` has a built-in chevron. `.nb-textarea` is resizable.
`.nb-input-group` composes an icon + borderless input with a shared focus ring.

### 4.4 Switch, checkbox, radio, range

```html
<label class="nb-switch">
  <input type="checkbox" checked>
  <span class="nb-switch__track"></span>
</label>

<label class="nb-checkbox"><input type="checkbox" checked> Enable</label>
<label class="nb-radio"><input type="radio" name="g" checked> Option</label>
<input class="nb-range" type="range" min="0" max="100">
```

Switch: 40×22 track, 16px thumb, 18px spring travel, accent when on. The thumb
stretches to 20px while pressed and glows softly when on. Always pair a switch
with a `.nb-label` describing the setting.

### 4.5 Card — `.nb-card`

```html
<section class="nb-card">
  <header class="nb-card__header">
    <h3 class="nb-card__title">Appearance</h3>
    <button class="nb-btn nb-btn--sm">Reset</button>
  </header>
  <div class="nb-card__body">…</div>
  <footer class="nb-card__footer">
    <button class="nb-btn nb-btn--primary">Apply</button>
  </footer>
</section>
```

Modifiers: `--glass` (frosted, popup shadow), `--interactive` (pointer + 2px
hover lift + pressed squash), `--list` (glass card that hosts list rows
directly: `padding` 6px, `gap` 2px). Add `.is-selected` to an interactive card
for the accent border, tinted fill, focus ring and selection pop.

### 4.6 List rows — `.nb-list` `.nb-list-item`

The base for tabs, bookmarks, history entries, downloads and settings rows.

```html
<div class="nb-list" role="list">
  <button class="nb-list-item is-active" role="listitem" aria-selected="true">
    <span class="nb-list-item__icon"><img src="…" alt=""></span>
    <span class="nb-list-item__body">
      <span class="nb-list-item__title">Napture</span>
      <span class="nb-list-item__meta">napture.org</span>
    </span>
    <span class="nb-list-item__trailing">14:32</span>
    <span class="nb-list-item__actions">
      <button class="nb-icon-btn" aria-label="Close">…</button>
    </span>
  </button>
</div>
```

States: `:hover` (slides 2px toward the pointer), `.is-active` /
`[aria-selected="true"]`, `.is-disabled` / `[aria-disabled="true"]`, and
`.is-highlighted` for the keyboard-selected row in autocomplete / type-ahead
lists (accent tint plus a 3px accent bar, mirrored by `aria-selected`).
`__actions` is hidden until hover/active — never require it to be visible to
perform the row's primary action. `__desc` is the wrapping explanation under a
row title (settings rows); `__meta` is single-line metadata that truncates.

### 4.7 Menu — `.nb-menu` `.nb-menu__item`

The browser's core floating surface (app menu, context menus, omnibar popups).

```html
<div class="nb-menu" role="menu">
  <button class="nb-menu__item" role="menuitem">
    <span class="nb-menu__icon"><svg …></svg></span>
    <span class="nb-menu__label">New Tab</span>
    <span class="nb-menu__meta">Ctrl+T</span>
  </button>
  <div class="nb-menu__divider"></div>
  <div class="nb-menu__group">Danger zone</div>
  <button class="nb-menu__item is-disabled" role="menuitem">Clear data</button>
</div>
```

Parts: `__icon` (16px, muted → accent on hover), `__label` (truncating, flex),
`__meta` (right-aligned, 11px, muted), `__chevron` (drawn submenu
affordance), `__divider`, `__group` (uppercase section label), `__footer`.
States: `:hover`, `.is-selected`, `[aria-expanded="true"]`, `.is-disabled`.

Rules: menus are translucent glass surfaces (`--nb-popup-glass`): 10px radius,
6px padding, 2px gap, 28px rows, 1px border, no gradient,
`backdrop-filter: blur(20px) saturate(150%)` and no drop shadow. Their tone
still comes from the page, so a menu always belongs to the site it opened over.
The same glass treatment applies to the chrome dropdowns, the tab context menu,
the omnibar popups and the panel menus; `--nb-popup-bg` stays opaque for chips
and the layout editor bar, which must stay readable without a blur. A menu never
scrolls internally on chrome; use a panel for long content. `.nb-menu--list`
hosts `.nb-list-item` rows (address autocomplete, command lists) on the same
surface; the rows pick up `--nb-popup-*` instead of the page-panel colours.

Nested panels use the same component: `.nb-menu--submenu`, opened from an item
with `.has-submenu`. The copy reads `Reopen in Container` → container list
rather than a flat wall of destinations or a separate dialog. Chains may nest
more than once (`Download Media` → `Audio` → `MP3` → bitrate), so overlay views
reserve a column per level with `menuChainWidth(menuDepth(template))`; place the
panels left of the parent near the right edge so the parent stays under the
pointer.

When a menu lives in its own overlay view, size that view with
`menuOuterHeight(itemCount, dividerCount)` from `design-tokens.js` instead of
hard-coding a pixel height: it mirrors these metrics (border, padding, row,
divider, gap) and a test keeps it in sync with the tokens. Rounding a height
down clips the last row.

Site tinting: call `buildSitePalette(pageTone)` from `napture/site-palette.js`
and apply its tokens to the popup root. The main process passes the same token
map into data-URL overlays; never re-derive colours in a second place.

### 4.8 Popover — `.nb-popover`

Positioned floating surface for flyouts and anchored panels. Same skin as
`.nb-menu`, no internal layout. Add `position` via inline style or a layout
parent, never a new z-index.

### 4.9 Tooltip — `.nb-tooltip`

Small, non-interactive label. 11px type, 8px radius, `pointer-events: none`.

### 4.10 Modal — `.nb-modal`

```html
<div class="nb-modal" role="dialog" aria-modal="true">
  <div class="nb-modal__dialog">
    <header class="nb-modal__header">
      <div>
        <h2 class="nb-modal__title">Clear history?</h2>
        <p class="nb-modal__desc">This cannot be undone.</p>
      </div>
      <button class="nb-modal__close" aria-label="Close">×</button>
    </header>
    <div class="nb-modal__body">…</div>
    <footer class="nb-modal__footer">
      <button class="nb-btn nb-btn--ghost">Cancel</button>
      <button class="nb-btn nb-btn--danger">Clear</button>
    </footer>
  </div>
</div>
```

Sizes: `--sm` 360, default 460, `--lg` 640, `--xl` 860px.
Hide with `[hidden]` or `.is-hidden`. One primary action per modal, rightmost.

### 4.11 Badge, chip, keycap

```html
<span class="nb-badge">Default</span>
<span class="nb-badge nb-badge--accent">New</span>
<span class="nb-badge nb-badge--warning nb-badge--dot">Alpha</span>
<button class="nb-chip is-active">Filter</button>
<kbd class="nb-kbd">Ctrl</kbd>
```

Badges: 18px pill, uppercase 10px semibold. Variants `--accent/--success/
--warning/--danger`, `--dot` prefix. Chips: interactive 28px pill.
Keycaps: bordered, 20px, for shortcut hints.

Chrome only: the link bar's blocked-permission pills (`#permission-badges`)
use the danger tokens and collapse into a slashed icon after their name slides
in. They live in `userChrome.css` because they never appear outside the link
bar, and they open the same Permissions menu as the three-dot page menu.

### 4.12 Tabs — `.nb-tabs` `.nb-tab`

Underlined horizontal tabs. `aria-selected="true"` / `.is-active` draws the
2px accent underline.

### 4.13 Navigation — `.nb-nav` `.nb-nav__item`

Settings-style vertical nav. `.is-active` / `[aria-current="page"]` gets the
active fill; icons turn accent. `__badge` is a right-aligned count pill.

### 4.14 Empty state — `.nb-empty`

```html
<div class="nb-empty">
  <div class="nb-empty__icon"><svg …></svg></div>
  <div class="nb-empty__title">No downloads yet</div>
  <p class="nb-empty__desc">Files you download appear here.</p>
</div>
```

Every list must define its empty state. Copy is sentence case, no exclamation
marks.

### 4.15 Progress, spinner, skeleton

```html
<div class="nb-progress"><div class="nb-progress__bar" style="width:42%"></div></div>
<div class="nb-progress nb-progress--indeterminate"><div class="nb-progress__bar"></div></div>
<div class="nb-progress nb-progress--gradient"><div class="nb-progress__bar"></div></div>
<span class="nb-spinner"></span>
<div class="nb-skeleton nb-skeleton--title"></div>
```

`--gradient` is the brand loading bar (indigo → purple → pink → cyan).
Skeleton variants: `--text`, `--title`, `--avatar`.

### 4.16 Section and divider

```html
<section class="nb-section">
  <header class="nb-section__header">
    <h2 class="nb-section__title">Privacy</h2>
    <p class="nb-section__desc">Control what Napture stores.</p>
  </header>
  …
</section>
<hr class="nb-divider">
<div class="nb-divider nb-divider--vertical"></div>
```

### 4.17 Segmented control

```html
<div class="nb-segmented">
  <button class="nb-segmented__item is-active">Standard</button>
  <button class="nb-segmented__item">Strict</button>
</div>
```

### 4.18 Scroll region — `.nb-scroll`

Edge fades for any scrollable surface. Put `nb-scroll` on the scrolling
element; `napture/scroll-mask.js` adds `can-scroll-up`, `can-scroll-down`,
`can-scroll-left` and `can-scroll-right` from the live scroll position, and
the class rules turn those into mask gradients. A fade therefore exists only
while content continues past that edge, and it works over translucent panels
because it masks the content instead of painting a gradient.

```html
<div class="nb-scroll">…</div>
<div class="nb-scroll nb-scroll--x">…</div> <!-- horizontal only -->
```

Depth: `--nb-scroll-fade-size` (28px default) or `--nb-scroll-fade` per
region. The chrome renderer loads the runtime with a `<script>` tag; generated
pages inline it via `getSharedScrollMaskScript()` from
`napture/src/components/shared-ui.js`.

### 4.19 Sidebar shell — `.nb-sidebar__*`

Full-page system surfaces share one sidebar: a 240px `.nb-sidebar` column with
a `.nb-sidebar__header` (18px icon + 15px title), a scrollable
`.nb-sidebar__nav` hosting `.nb-nav`, and an optional `.nb-sidebar__footer`
note. Build it with `sidebar()` from the elements library rather than repeating
the Chrome UI's sidebar markup.

### 4.20 Panel layout preview — `.nb-layout-preview`

A miniature of a stored panel layout, for choosing between presets. One
`__strip` per top panel, `__col` for the left panel and `__page` for the
content area; each widget becomes a `__chip` named after its type (`--brand`,
`--address`, `--tab`, `--pin`, `--bookmark`, `--item`, `--button`, `--window`,
`--spacer`, `--divider`). Build it from the layout document itself, never from
a hand-drawn sketch, so the thumbnail cannot disagree with what applying the
preset writes.

```html
<span class="nb-layout-preview" aria-hidden="true">
  <span class="nb-layout-preview__strip">
    <span class="nb-layout-preview__chip nb-layout-preview__chip--brand"></span>
    <span class="nb-layout-preview__chip nb-layout-preview__chip--address"></span>
  </span>
  <span class="nb-layout-preview__main">
    <span class="nb-layout-preview__page">
      <span class="nb-layout-preview__line"></span>
    </span>
  </span>
</span>
```

It is decorative: mark it `aria-hidden` and keep the layout's name as the
accessible label. `napture/onboarding.js` builds it with
`buildLayoutPreview(layout)`.

---

## 4A. Elements library — `napture/src/components/elements.js`

The markup counterpart to this stylesheet. Every generated system page builds
shared controls through these pure builders instead of re-writing HTML, so a
component change reaches Settings, History, Downloads, the setup wizard and new
surfaces together.

| Builder | Output |
| --- | --- |
| `icon(name, { size })` | Registry SVG (`settings`, `history`, `downloads`, `search`, `globe`, …) or raw inner markup. |
| `button({ label, variant, size, icon, iconOnly, block, attrs })` | `.nb-btn` with variant/size classes and an accessible name for icon-only actions. |
| `iconButton({ icon, label })` | `.nb-icon-btn`; `label` becomes `aria-label`. |
| `switchControl({ id, checked, attrs, wrapper })` | `.nb-switch` + `.nb-switch__track`; `wrapper: 'span'` for use inside another label. `attrs` land on the input. |
| `navItem({ label, icon, active, badge, attrs, tag })` | One `.nb-nav__item`; `tag: 'button'` for step rails. Active rows get `.is-active` and `aria-current`. |
| `nav({ items, ariaLabel })` | Labelled `<nav>` around `.nb-nav.nb-scroll`. |
| `sidebar({ title, icon, items, footer })` | The complete `.nb-sidebar` shell used by system pages. |
| `segmented({ id, items, ariaLabel })` | `.nb-segmented` with `aria-pressed`. |
| `emptyState({ icon, title, description })` | `.nb-empty` with icon, title and description. |

Pages pass **data**, not markup: nav sections are arrays of
`{ target, label, icon }`, settings rows call `switchControl(...)`, and actions
call `button(...)`. Legacy `.btn` / `.nav-item` class names may remain on an
element as behaviour hooks for page scripts, but they carry no styles of their
own — the `nb-*` component does the painting and the motion.

---

## 5. Utilities

Layout: `.nb-u-flex`, `.nb-u-row`, `.nb-u-col`, `.nb-u-center`,
`.nb-u-between`, `.nb-u-end`, `.nb-u-wrap`, `.nb-u-grow`, `.nb-u-nogrow`,
`.nb-u-spacer`.
Spacing: `.nb-u-gap-1..7`, `.nb-u-mt-4`, `.nb-u-mb-6`.
Text: `.nb-u-muted`, `.nb-u-secondary`, `.nb-u-mono`, `.nb-u-text-xs`,
`.nb-u-text-sm`, `.nb-u-bold`, `.nb-u-nowrap`, `.nb-u-text-center`.
Behaviour: `.nb-u-hidden`, `.nb-u-truncate`, `.nb-u-selectable`, `.nb-u-sr-only`.

Utilities never carry colour/identity — they adjust layout or emphasis only.

---

## 6. Accessibility contracts

- Every icon-only button needs `aria-label`.
- Menus: `role="menu"` + `role="menuitem"`; disabled items use
  `aria-disabled="true"` or `.is-disabled`.
- Modals: `role="dialog"`, `aria-modal="true"`, labelled by the title.
- Lists that track selection: `aria-selected` (mirrored by `.is-active`).
- Never remove `:focus-visible` outlines; the system supplies them.
- Minimum hit target: `--nb-control-sm` (28px); `--nb-control-md` (32px) for
  primary chrome controls.
- Motion honours `prefers-reduced-motion` automatically.

---

## 7. Adding a new UI surface

1. Pick the surface: `data-nb-surface="chrome"` or `"page"`.
2. Load the system once:
   - Chrome renderer: `@import "../../styles/design-system.css";` (already done
     by `userChrome.css`).
   - Generated page: `${getSharedThemeCss()}` from
     `src/components/shared-ui.js`, or `<link rel="stylesheet" href="styles/design-system.css">`
     for static files.
3. Build with `.nb-*` components and layout primitives. No new colour or
   spacing literals. Render shared elements through
   `napture/src/components/elements.js`; add a builder there when two pages
   would otherwise duplicate the same markup.
4. Extend with page-scoped CSS only for composition (grid tracks, widths). If
   you need a new visual primitive, add it to `design-system.css` and document
   it here.
5. If the value must reach the main process, add it to `design-tokens.js` and
   run the tests — parity is enforced.

---

## 8. Migration status

| Surface | Status |
| --- | --- |
| `userChrome.css` (header, sidebar, tabs, menus, viewport) | Imports the system; local token block removed; 202 lines of duplicate rules removed. |
| `themes.css` legacy components | Compatibility layer over the system; no tokens of its own. |
| Settings page | Library sidebar/nav/toggles/buttons; system inlined; `data-nb-surface="page"`. |
| Downloads page | Library sidebar/nav/buttons; system inlined; `data-nb-surface="page"`. |
| History page | Library sidebar/nav/buttons; system inlined; `data-nb-surface="page"`. |
| First-run setup window | Centered single-column wizard: a "Meet Napture" hero with the logo and one setup button, then centered icon/title/subtitle screens with described choice cards, progress dots and Back/Next actions. Library toggles/segments/actions; system inlined in its own window; `data-nb-surface="chrome"`, shell and titlebar like What's New; layout cards use `.nb-layout-preview` built from each preset's own panels; the search engine chooser uses described engine cards. |
| Updater window | Linked; tokens only. |
| Context menu + omnibar overlays (`main.js`, `omnibar-popup.*`) | Built from `.nb-menu` / `.nb-menu__item`; the design system is inlined into the data-URL context menu. |
| Address-bar suggestions overlay | `.nb-menu.nb-menu--list` + `.nb-list-item` (`.is-highlighted` for keyboard selection); site palette passed into the data-URL document. |
| `src/constants/theme.js`, `src/components/ui-builder.js`, `src/components/shared-ui.js` | Thin adapters over the system. |

Every browser UI surface now renders from the design system. New UI should extend
`design-system.css` (and this document) rather than introduce surface-local
styles.
