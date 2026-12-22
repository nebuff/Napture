// Napture Global Elements Library
//
// The canonical builders for system-page UI: sidebars, navigation, buttons,
// switches, segmented controls and feedback states. Settings, History,
// Downloads, the first-run wizard and every new surface compose their markup
// from this module instead of writing one-off HTML, so a component change in
// napture/styles/design-system.css reaches every page at once.
//
// Builders are pure string functions (no Electron, no DOM) so they can run in
// the main process and in tests. Add a builder here when a new element is
// shared by more than one page; page-specific layout stays with the page.

const ICONS = {
  settings: '<circle cx="12" cy="12" r="3"></circle><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z"></path>',
  appearance: '<circle cx="13.5" cy="6.5" r=".5" fill="currentColor"></circle><circle cx="17.5" cy="10.5" r=".5" fill="currentColor"></circle><circle cx="8.5" cy="7.5" r=".5" fill="currentColor"></circle><circle cx="6.5" cy="12.5" r=".5" fill="currentColor"></circle><path d="M12 2C6.5 2 2 6.5 2 12s4.5 10 10 10c.92 0 1.7-.72 1.7-1.61 0-.43-.17-.83-.44-1.13-.27-.3-.44-.7-.44-1.13 0-.89.72-1.61 1.61-1.61h1.9c3.09 0 5.67-2.58 5.67-5.67 0-4.97-4.43-8.85-10-8.85z"></path>',
  toolbar: '<rect x="3" y="3" width="18" height="18" rx="2" ry="2"></rect><line x1="3" y1="9" x2="21" y2="9"></line><line x1="9" y1="21" x2="9" y2="9"></line>',
  extensions: '<path d="M20.5 11H19V7a2 2 0 0 0-2-2h-4V3.5a2.5 2.5 0 0 0-5 0V5H4a2 2 0 0 0-2 2v4h1.5a2.5 2.5 0 0 1 0 5H2v4a2 2 0 0 0 2 2h4v-1.5a2.5 2.5 0 0 1 5 0V22h4a2 2 0 0 0 2-2v-4h1.5a2.5 2.5 0 0 0 0-5z"></path>',
  snippets: '<path d="M16 18l6-6-6-6"></path><path d="M8 6l-6 6 6 6"></path>',
  import: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path><polyline points="7 10 12 15 17 10"></polyline><line x1="12" y1="15" x2="12" y2="3"></line>',
  search: '<circle cx="11" cy="11" r="8"></circle><line x1="21" y1="21" x2="16.65" y2="16.65"></line>',
  privacy: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"></path>',
  containers: '<rect x="3" y="3" width="7" height="7" rx="1"></rect><rect x="14" y="3" width="7" height="7" rx="1"></rect><rect x="3" y="14" width="7" height="7" rx="1"></rect><rect x="14" y="14" width="7" height="7" rx="1"></rect>',
  sync: '<polyline points="23 4 23 10 17 10"></polyline><polyline points="1 20 1 14 7 14"></polyline><path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15"></path>',
  grimoire: '<path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"></path><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"></path><path d="M10 7h6M10 11h6"></path>',
  globe: '<circle cx="12" cy="12" r="10"></circle><line x1="2" y1="12" x2="22" y2="12"></line><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"></path>',
  downloads: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path><polyline points="7 10 12 15 17 10"></polyline><line x1="12" y1="15" x2="12" y2="3"></line>',
  system: '<rect x="4" y="4" width="16" height="16" rx="2" ry="2"></rect><rect x="9" y="9" width="6" height="6"></rect><line x1="9" y1="1" x2="9" y2="4"></line><line x1="15" y1="1" x2="15" y2="4"></line><line x1="9" y1="20" x2="9" y2="23"></line><line x1="15" y1="20" x2="15" y2="23"></line><line x1="20" y1="9" x2="23" y2="9"></line><line x1="20" y1="15" x2="23" y2="15"></line><line x1="1" y1="9" x2="4" y2="9"></line><line x1="1" y1="15" x2="4" y2="15"></line>',
  protocols: '<rect x="2" y="2" width="20" height="8" rx="2" ry="2"></rect><rect x="2" y="14" width="20" height="8" rx="2" ry="2"></rect><line x1="6" y1="6" x2="6.01" y2="6"></line><line x1="6" y1="18" x2="6.01" y2="18"></line>',
  browser: '<rect x="3" y="4" width="18" height="16" rx="2" ry="2"></rect><line x1="3" y1="10" x2="21" y2="10"></line><line x1="9" y1="20" x2="15" y2="20"></line>',
  dev: '<polyline points="4 17 10 11 4 5"></polyline><line x1="12" y1="19" x2="20" y2="19"></line>',
  reset: '<polyline points="1 4 1 10 7 10"></polyline><path d="M3.51 15a9 9 0 1 0 2.13-9.36L1 10"></path>',
  about: '<circle cx="12" cy="12" r="10"></circle><line x1="12" y1="16" x2="12" y2="12"></line><line x1="12" y1="8" x2="12.01" y2="8"></line>',
  network: '<path d="M5 12.55a11 11 0 0 1 14.08 0"></path><path d="M1.42 9a16 16 0 0 1 21.16 0"></path><path d="M8.53 16.11a6 6 0 0 1 6.95 0"></path><line x1="12" y1="20" x2="12.01" y2="20"></line>',
  power: '<path d="M18.36 6.64a9 9 0 1 1-12.73 0"></path><line x1="12" y1="2" x2="12" y2="12"></line>',
  history: '<circle cx="12" cy="12" r="10"></circle><polyline points="12 6 12 12 16 14"></polyline>',
  clear: '<polyline points="3 6 5 6 21 6"></polyline><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>',
  folder: '<path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"></path>',
  check: '<polyline points="20 6 9 17 4 12"></polyline>',
  x: '<line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line>',
  chevronRight: '<polyline points="9 18 15 12 9 6"></polyline>',
  chevronDown: '<polyline points="6 9 12 15 18 9"></polyline>',
  plus: '<line x1="12" y1="5" x2="12" y2="19"></line><line x1="5" y1="12" x2="19" y2="12"></line>'
};

function escapeHtml(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

/** Serialise an attribute map. `true` renders a bare attribute. */
function attrs(map) {
  const source = map && typeof map === 'object' ? map : {};
  return Object.keys(source)
    .filter((key) => source[key] !== undefined && source[key] !== null && source[key] !== false)
    .map((key) => (source[key] === true ? key : `${key}="${escapeHtml(source[key])}"`))
    .join(' ');
}

/**
 * An inline SVG icon from the shared registry. Pass raw inner markup instead
 * of a name for one-off icons the registry does not carry yet.
 */
function icon(name, options = {}) {
  const source = ICONS[name] || String(name || '');
  const size = Number(options.size) || 16;
  const width = options.strokeWidth || 2;
  const className = options.className ? ` class="${escapeHtml(options.className)}"` : '';
  const label = options.label
    ? ` role="img" aria-label="${escapeHtml(options.label)}"`
    : ' aria-hidden="true"';
  return `<svg${className} width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round"${label}>${source}</svg>`;
}

/**
 * `.nb-btn` action. `variant` is primary | secondary | ghost | danger |
 * success; `size` is sm | lg. With `iconOnly`, `label` becomes the accessible
 * name and `icon` is the only content.
 */
function button(options = {}) {
  const {
    label = '',
    variant = '',
    size = '',
    icon: iconName = '',
    iconOnly = false,
    block = false,
    id = '',
    className = '',
    attrs: extra = {},
    type = 'button',
    title = ''
  } = options;

  const classes = ['nb-btn'];
  if (variant) classes.push(`nb-btn--${variant}`);
  if (size) classes.push(`nb-btn--${size}`);
  if (iconOnly) classes.push('nb-btn--icon');
  if (block) classes.push('nb-btn--block');
  if (className) classes.push(className);

  const iconMarkup = iconName ? icon(iconName, { size: size === 'sm' ? 14 : 16 }) : '';
  const content = iconOnly ? iconMarkup : `${iconMarkup}${label ? `<span>${escapeHtml(label)}</span>` : ''}`;
  const labelled = iconOnly && label ? ` aria-label="${escapeHtml(label)}"` : '';
  const titleAttr = title ? ` title="${escapeHtml(title)}"` : '';
  const idAttr = id ? ` id="${escapeHtml(id)}"` : '';
  const extraAttrs = attrs(extra);

  return `<button type="${escapeHtml(type)}" class="${classes.join(' ')}"${idAttr}${labelled}${titleAttr}${extraAttrs ? ` ${extraAttrs}` : ''}>${content}</button>`;
}

/** `.nb-icon-btn` chrome/toolbar action. Always needs an accessible label. */
function iconButton(options = {}) {
  const {
    icon: iconName = '',
    label = '',
    id = '',
    className = '',
    attrs: extra = {},
    size = 15,
    title = ''
  } = options;

  const classes = ['nb-icon-btn'];
  if (className) classes.push(className);
  const idAttr = id ? ` id="${escapeHtml(id)}"` : '';
  const titleAttr = title ? ` title="${escapeHtml(title)}"` : '';
  const extraAttrs = attrs(extra);

  return `<button type="button" class="${classes.join(' ')}"${idAttr} aria-label="${escapeHtml(label)}"${titleAttr}${extraAttrs ? ` ${extraAttrs}` : ''}>${icon(iconName, { size })}</button>`;
}

/**
 * `.nb-switch` toggle. The page owns the row around it, so the switch keeps
 * the same markup as the design system examples.
 */
function switchControl(options = {}) {
  const {
    id = '',
    checked = false,
    inputAttrs = {},
    className = '',
    attrs: extra = {},
    labelAttrs = {},
    wrapper = 'label'
  } = options;

  const tag = wrapper === 'span' ? 'span' : 'label';
  const classes = ['nb-switch'];
  if (className) classes.push(className);
  const idAttr = id ? ` id="${escapeHtml(id)}"` : '';
  const inputExtras = attrs({ ...extra, ...inputAttrs });
  const wrapperExtras = attrs(labelAttrs);

  return `<${tag} class="${classes.join(' ')}"${wrapperExtras ? ` ${wrapperExtras}` : ''}>`
    + `<input type="checkbox"${idAttr}${checked ? ' checked' : ''}${inputExtras ? ` ${inputExtras}` : ''}>`
    + '<span class="nb-switch__track" aria-hidden="true"></span>'
    + `</${tag}>`;
}

/** One `.nb-nav__item` row. `tag` can be `li` (lists) or `button` (rails). */
function navItem(options = {}) {
  const {
    label = '',
    icon: iconName = '',
    active = false,
    id = '',
    className = '',
    attrs: extra = {},
    badge = null,
    tag = 'li'
  } = options;

  const classes = ['nb-nav__item'];
  if (active) classes.push('is-active');
  if (className) classes.push(className);

  const isButton = tag === 'button';
  const idAttr = id ? ` id="${escapeHtml(id)}"` : '';
  const current = active
    ? (isButton ? ' aria-current="step"' : ' aria-current="page"')
    : '';
  const typeAttr = isButton ? ' type="button"' : '';
  const extraAttrs = attrs(extra);
  const badgeMarkup = badge == null
    ? ''
    : `<span class="nb-nav__badge"${badge && badge.id ? ` id="${escapeHtml(badge.id)}"` : ''}>${escapeHtml(badge && badge.text !== undefined ? badge.text : badge)}</span>`;

  return `<${tag}${typeAttr} class="${classes.join(' ')}"${idAttr}${current}${extraAttrs ? ` ${extraAttrs}` : ''}>`
    + `${iconName ? icon(iconName) : ''}`
    + `<span>${escapeHtml(label)}</span>`
    + badgeMarkup
    + `</${tag}>`;
}

/** A scrollable `.nb-nav` list wrapped in a labelled `<nav>`. */
function nav(options = {}) {
  const { items = [], ariaLabel = '', className = '', id = '' } = options;
  const classes = ['nb-nav', 'nb-scroll'];
  if (className) classes.push(className);
  const label = ariaLabel ? ` aria-label="${escapeHtml(ariaLabel)}"` : '';
  const idAttr = id ? ` id="${escapeHtml(id)}"` : '';
  const rows = items.map((item) => {
    if (item && typeof item === 'object' && item.group) {
      return `<li class="nb-nav__group-label" role="presentation">${escapeHtml(item.group)}</li>`;
    }
    return navItem(item);
  }).join('');
  return `<nav${idAttr}${label}><ul class="${classes.join(' ')}">${rows}</ul></nav>`;
}

/**
 * A full system-page sidebar: header, navigation and optional footer note.
 * This is the shell Settings, History and Downloads share.
 */
function sidebar(options = {}) {
  const {
    title = '',
    icon: iconName = '',
    items = [],
    footer = '',
    ariaLabel = title,
    className = ''
  } = options;

  const classes = ['nb-sidebar'];
  if (className) classes.push(className);

  const headerIcon = iconName ? `<span class="nb-sidebar__icon">${icon(iconName, { size: 18 })}</span>` : '';
  const footerMarkup = footer ? `<div class="nb-sidebar__footer">${footer}</div>` : '';

  return `<aside class="${classes.join(' ')}">`
    + `<div class="nb-sidebar__header">${headerIcon}<span class="nb-sidebar__title">${escapeHtml(title)}</span></div>`
    + `<div class="nb-sidebar__nav">${nav({ items, ariaLabel })}</div>`
    + footerMarkup
    + '</aside>';
}

/** `.nb-segmented` control. Items may carry their own data attributes. */
function segmented(options = {}) {
  const { items = [], ariaLabel = '', className = '', id = '' } = options;
  const classes = ['nb-segmented'];
  if (className) classes.push(className);
  const label = ariaLabel ? ` aria-label="${escapeHtml(ariaLabel)}"` : '';
  const idAttr = id ? ` id="${escapeHtml(id)}"` : '';
  const buttons = items.map((item) => {
    const itemClasses = ['nb-segmented__item'];
    if (item.active) itemClasses.push('is-active');
    const extra = attrs(item.attrs);
    return `<button type="button" class="${itemClasses.join(' ')}"${extra ? ` ${extra}` : ''} aria-pressed="${item.active ? 'true' : 'false'}">${escapeHtml(item.label)}</button>`;
  }).join('');
  return `<div class="${classes.join(' ')}"${idAttr} role="group"${label}>${buttons}</div>`;
}

/**
 * `.nb-input-group` search field: one bordered surface, a leading search icon,
 * and an unstyled input inside it. Every internal page uses this builder so
 * search fields cannot drift apart.
 */
function searchField(options = {}) {
  const {
    id = '',
    name = '',
    placeholder = '',
    label = placeholder,
    value,
    className = '',
    inputClassName = '',
    type = 'text',
    autocomplete = 'off',
    attrs: extra = {}
  } = options;

  const classes = ['nb-input-group'];
  if (className) classes.push(className);
  const inputClasses = ['nb-input'];
  if (inputClassName) inputClasses.push(inputClassName);

  const idAttr = id ? ` id="${escapeHtml(id)}"` : '';
  const nameAttr = name ? ` name="${escapeHtml(name)}"` : '';
  const placeholderAttr = placeholder ? ` placeholder="${escapeHtml(placeholder)}"` : '';
  const labelAttr = label ? ` aria-label="${escapeHtml(label)}"` : '';
  const valueAttr = value !== undefined && value !== null && value !== ''
    ? ` value="${escapeHtml(String(value))}"`
    : '';
  const extraAttrs = attrs(extra);

  return `<div class="${classes.join(' ')}">`
    + icon('search', { size: 15 })
    + `<input type="${escapeHtml(type)}" class="${inputClasses.join(' ')}"${idAttr}${nameAttr}${placeholderAttr}${labelAttr}${valueAttr} autocomplete="${escapeHtml(autocomplete)}"${extraAttrs ? ` ${extraAttrs}` : ''}>`
    + '</div>';
}

/**
 * `.nb-empty` feedback state. Every list should render one when it has no
 * rows, so pages never hand-write an empty state.
 */
function emptyState(options = {}) {
  const {
    icon: iconName = 'search',
    title = '',
    description = '',
    id = '',
    className = ''
  } = options;
  const classes = ['nb-empty'];
  if (className) classes.push(className);
  const idAttr = id ? ` id="${escapeHtml(id)}"` : '';
  const desc = description ? `<p class="nb-empty__desc">${escapeHtml(description)}</p>` : '';
  return `<div class="${classes.join(' ')}"${idAttr}>`
    + `<div class="nb-empty__icon">${icon(iconName, { size: 22 })}</div>`
    + `<div class="nb-empty__title">${escapeHtml(title)}</div>`
    + desc
    + '</div>';
}

module.exports = {
  ICONS,
  escapeHtml,
  attrs,
  icon,
  button,
  iconButton,
  switchControl,
  switch: switchControl,
  navItem,
  nav,
  sidebar,
  segmented,
  searchField,
  emptyState
};
