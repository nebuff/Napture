// Context menu IPC: the tab context menu, toolbar folder menus, clipboard reads
// and dispatching the clicked menu action. The overlay that renders the menu
// and the shared action target stay owned by the main process.
// Menus render their icons as trusted HTML, so bookmark favicons are limited
// to image sources and attribute-escaped before they reach the overlay.
function safeFaviconUrl(value) {
  const url = typeof value === 'string' ? value.trim() : '';
  if (!url) return '';
  return /^(data:image\/|https:\/\/)/i.test(url) ? url : '';
}

function escapeMenuAttribute(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function bookmarkMenuIcon(favicon) {
  const url = safeFaviconUrl(favicon);
  if (url) return '<img src="' + escapeMenuAttribute(url) + '" alt="">';
  return '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="12" cy="12" r="9"></circle><path d="M3 12h18"></path><path d="M12 3a15 15 0 0 1 4 9 15 15 0 0 1-4 9 15 15 0 0 1-4-9 15 15 0 0 1 4-9z"></path></svg>';
}

module.exports = function registerContextMenuIpc(deps) {
  const {
    ipcMain,
    clipboard,
    getWindowFromWebContents,
    getMainWindow,
    getWindowState,
    hidePageColorPicker,
    hideContextMenu,
    showCustomContextMenu,
    t,
    contextMenuActions,
    getCurrentContextMenuTarget
  } = deps;

  ipcMain.on('show-tab-context-menu', (event, items, coords) => {
    try {
      const win = getWindowFromWebContents(event.sender) || getMainWindow();
      if (!win || win.isDestroyed() || !Array.isArray(items)) return;
      const menuState = getWindowState(win);
      if (menuState && menuState.isPageColorPickerVisible) hidePageColorPicker(win, menuState);

      const buildTemplate = (menuItems) => menuItems.map(item => {
        if (!item) return null;
        if (item.type === 'separator') return { type: 'separator' };
        const entry = {
          label: item.label,
          enabled: item.enabled !== false,
          icon: typeof item.icon === 'string' ? item.icon : null,
          accelerator: item.accelerator || null
        };
        if (Array.isArray(item.submenu) && item.submenu.length > 0) {
          entry.submenu = buildTemplate(item.submenu);
          return entry;
        }
        entry.click = () => {
          try {
            if (win && !win.isDestroyed() && win.webContents && !win.webContents.isDestroyed()) {
              win.webContents.send('tab-context-menu-action', item.action, item.payload);
            }
          } catch (err) {
            console.error('[ContextMenu] tab-context-menu-action click error:', err);
          }
        };
        return entry;
      }).filter(Boolean);

      const template = buildTemplate(items);

      showCustomContextMenu(template, coords ? coords.x : null, coords ? coords.y : null, event.sender, {
        placement: coords ? coords.placement : null,
        anchor: coords ? coords.anchor : null
      });
    } catch (err) {
      console.error('[ContextMenu] show-tab-context-menu error:', err);
    }
  });

  ipcMain.on('show-toolbar-folder-menu', (event, data) => {
    try {
      const win = getWindowFromWebContents(event.sender) || getMainWindow();
      if (!win || win.isDestroyed() || !data || !Array.isArray(data.items)) return;

      // A folder entry can carry submenu rows (nested folders). Leaves report
      // their whole bookmark object back to the renderer so it can reuse the
      // saved tab and container.
      const buildFolderTemplate = (items) => items.map((child) => {
        if (!child) return null;
        if (child.type === 'separator') return { type: 'separator' };
        const entry = {
          label: child.name || child.id || t('item'),
          enabled: child.enabled !== false
        };
        // Folder rows keep their id too, so they can be dragged and can take a
        // bookmark dropped into them.
        if (child.bookmarkId) entry.bookmarkId = String(child.bookmarkId);
        if (Array.isArray(child.submenu) && child.submenu.length > 0) {
          entry.submenu = buildFolderTemplate(child.submenu);
          return entry;
        }
        if (child.bookmarkId) entry.icon = bookmarkMenuIcon(child.favicon);
        entry.click = () => {
          try {
            if (win && !win.isDestroyed() && win.webContents && !win.webContents.isDestroyed()) {
              win.webContents.send('toolbar-folder-item-clicked', child);
            }
          } catch (err) {
            console.error('[ContextMenu] toolbar-folder-item-clicked error:', err);
          }
        };
        return entry;
      }).filter(Boolean);

      const template = buildFolderTemplate(data.items);

      showCustomContextMenu(template, data.x, data.y, event.sender, {
        hoverClose: !!data.hoverClose,
        placement: data.placement,
        anchor: data.anchor
      });
    } catch (err) {
      console.error('[ContextMenu] show-toolbar-folder-menu error:', err);
    }
  });

  // The context-menu overlay reports whether the cursor is over the menu. A
  // hover-opened folder menu must not close while the pointer is inside it.
  ipcMain.on('context-menu-hovered', (event, hovered) => {
    const win = getWindowFromWebContents(event.sender) || getMainWindow();
    const state = win && !win.isDestroyed() ? getWindowState(win) : null;
    if (state) state.isContextMenuHovered = !!hovered;
  });

  ipcMain.on('hide-toolbar-folder-menu', (event) => {
    try {
      const win = getWindowFromWebContents(event.sender) || getMainWindow();
      if (!win || win.isDestroyed()) return;
      const state = getWindowState(win);
      if (state && state.isContextMenuHovered) return;
      hideContextMenu(win);
    } catch (err) {
      console.error('[ContextMenu] hide-toolbar-folder-menu error:', err);
    }
  });

  // The folder menu is its own view, so a bookmark dragged inside it never
  // reaches the bookmarks bar as a native drop. The overlay reports the pointer
  // and the row under it; map the screen point into the chrome window and hand
  // the drop to the renderer that owns the bar.
  ipcMain.on('bookmark-menu-drag', (event, data) => {
    try {
      const win = getWindowFromWebContents(event.sender) || getMainWindow();
      if (!win || win.isDestroyed() || !data || !data.id) return;
      if (!win.webContents || win.webContents.isDestroyed()) return;
      const bounds = win.getContentBounds ? win.getContentBounds() : win.getBounds();
      const hasPoint = Number.isFinite(data.screenX) && Number.isFinite(data.screenY);
      const x = hasPoint ? Math.round(data.screenX - bounds.x) : null;
      const y = hasPoint ? Math.round(data.screenY - bounds.y) : null;
      const state = getWindowState(win);
      const menuBounds = state && state.contextMenuView && typeof state.contextMenuView.getBounds === 'function'
        ? state.contextMenuView.getBounds()
        : null;
      const insideMenu = Boolean(menuBounds && x !== null && y !== null &&
        x >= menuBounds.x && x <= menuBounds.x + menuBounds.width &&
        y >= menuBounds.y && y <= menuBounds.y + menuBounds.height);
      const rawPosition = data.menuTarget && data.menuTarget.position;
      const menuTarget = data.menuTarget && data.menuTarget.id
        ? {
          id: String(data.menuTarget.id),
          position: rawPosition === 'after' || rawPosition === 'inside' ? rawPosition : 'before'
        }
        : null;
      win.webContents.send('bookmark-menu-drag', {
        id: String(data.id),
        phase: data.phase === 'end' ? 'end' : 'move',
        x: x,
        y: y,
        insideMenu: insideMenu,
        menuTarget: menuTarget
      });
    } catch (err) {
      console.error('[ContextMenu] bookmark-menu-drag error:', err);
    }
  });

  // Middle-click paste in the address bar reads the clipboard before navigating.
  ipcMain.handle('clipboard:read-text', () => {
    try {
      return clipboard.readText();
    } catch (err) {
      return '';
    }
  });

  // Runs an edit role (cut/copy/paste/...) against the webContents the menu was
  // opened over. The menu overlay holds focus while it is up, so the target is
  // focused again first and the command runs on the next tick.
  function executeContextMenuRole(item, target) {
    if (!item || !item.role) return;
    if (!target || target.isDestroyed() || (typeof target.isCrashed === 'function' && target.isCrashed())) return;

    const applyEdit = () => {
      if (!target || target.isDestroyed() || (typeof target.isCrashed === 'function' && target.isCrashed())) return;
      try {
        switch (item.role.toLowerCase()) {
          case 'cut': if (typeof target.cut === 'function') target.cut(); break;
          case 'copy': if (typeof target.copy === 'function') target.copy(); break;
          case 'paste': if (typeof target.paste === 'function') target.paste(); break;
          case 'selectall': if (typeof target.selectAll === 'function') target.selectAll(); break;
          case 'undo': if (typeof target.undo === 'function') target.undo(); break;
          case 'redo': if (typeof target.redo === 'function') target.redo(); break;
        }
      } catch (err) {
        console.error('[ContextMenu] Role action error:', err);
      }
    };

    try {
      if (typeof target.focus === 'function') target.focus();
    } catch (err) {
      console.error('[ContextMenu] Role focus error:', err);
    }
    setTimeout(applyEdit, 0);
  }

  ipcMain.on('context-menu-action', (event, index) => {
    try {
      const targetWin = getWindowFromWebContents(event.sender) || getMainWindow();
      // hideContextMenu() drops the shared target, so keep it for the edit roles.
      const menuTarget = getCurrentContextMenuTarget();
      if (targetWin && !targetWin.isDestroyed()) {
        hideContextMenu(targetWin);
      }
      if (index === -1 || typeof index !== 'number') return;
      const item = contextMenuActions.get(index);
      if (item && item.click) {
        try {
          item.click();
        } catch (err) {
          console.error('[ContextMenu] Action click error:', err);
        }
      }
      executeContextMenuRole(item, menuTarget);
    } catch (err) {
      console.error('[ContextMenu] context-menu-action error:', err);
    }
  });
};
