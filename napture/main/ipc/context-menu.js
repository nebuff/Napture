// Context menu IPC: the tab context menu, toolbar folder menus, clipboard reads
// and dispatching the clicked menu action. The overlay that renders the menu
// and the shared action target stay owned by the main process.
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

      showCustomContextMenu(template, coords ? coords.x : null, coords ? coords.y : null, event.sender);
    } catch (err) {
      console.error('[ContextMenu] show-tab-context-menu error:', err);
    }
  });

  ipcMain.on('show-toolbar-folder-menu', (event, data) => {
    try {
      const win = getWindowFromWebContents(event.sender) || getMainWindow();
      if (!win || win.isDestroyed() || !data || !Array.isArray(data.items)) return;

      const template = data.items.map((child) => {
        if (!child) return null;
        if (child.type === 'separator') return { type: 'separator' };
        return {
          label: child.name || child.id || t('item'),
          click: () => {
            try {
              if (win && !win.isDestroyed() && win.webContents && !win.webContents.isDestroyed()) {
                win.webContents.send('toolbar-folder-item-clicked', child);
              }
            } catch (err) {
              console.error('[ContextMenu] toolbar-folder-item-clicked error:', err);
            }
          }
        };
      }).filter(Boolean);

      showCustomContextMenu(template, data.x, data.y, event.sender);
    } catch (err) {
      console.error('[ContextMenu] show-toolbar-folder-menu error:', err);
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
