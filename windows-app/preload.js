const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('maximusDesktop', {
  getDefaults: () => ipcRenderer.invoke('config:defaults'),
  getConfig: () => ipcRenderer.invoke('config:get'),
  testConnection: (url) => ipcRenderer.invoke('config:test', url),

  listSystems: () => ipcRenderer.invoke('systems:list'),
  getActiveSystem: () => ipcRenderer.invoke('systems:active'),
  addSystem: (system) => ipcRenderer.invoke('systems:add', system),
  updateSystem: (system) => ipcRenderer.invoke('systems:update', system),
  removeSystem: (id) => ipcRenderer.invoke('systems:remove', id),
  switchSystem: (id) => ipcRenderer.invoke('systems:switch', id),
  openManageSystems: () => ipcRenderer.invoke('systems:manage'),
  openDashboard: () => ipcRenderer.invoke('app:open-dashboard'),
  saveConfig: (partial) => ipcRenderer.invoke('config:save', partial),

  /** Open URL in the OS browser (outside Maximus). */
  openExternal: (url) => ipcRenderer.invoke('shell:openExternal', url),
  goBack: () => ipcRenderer.invoke('nav:back'),
  goForward: () => ipcRenderer.invoke('nav:forward'),
  reload: () => ipcRenderer.invoke('nav:reload'),
  getNavState: () => ipcRenderer.invoke('nav:state'),
  onNavState: (handler) => {
    const listener = (_event, state) => handler(state);
    ipcRenderer.on('nav:state', listener);
    return () => ipcRenderer.removeListener('nav:state', listener);
  },
  onSystemsChanged: (handler) => {
    const listener = (_event, payload) => handler(payload);
    ipcRenderer.on('systems:changed', listener);
    return () => ipcRenderer.removeListener('systems:changed', listener);
  },

  getVersion: () => ipcRenderer.invoke('app:version'),
  checkForUpdates: () => ipcRenderer.invoke('updates:check'),
  checkInteractive: () => ipcRenderer.invoke('updates:check-interactive'),
  /** Step 1: download + extract setup (app stays open). */
  prepareUpdate: (url, version) => ipcRenderer.invoke('updates:prepare', url, version),
  /** Step 2: close app, replace files/icon, relaunch + reconnect. */
  applyUpdate: () => ipcRenderer.invoke('updates:apply'),
  /** One click: download + extract + install + restart. */
  downloadAndApplyUpdate: (url, version) => ipcRenderer.invoke('updates:download-and-apply', url, version),
  installUpdate: (url) => ipcRenderer.invoke('updates:install', url),
  getPreparedUpdate: () => ipcRenderer.invoke('updates:prepared'),
  onUpdateAvailable: (handler) => {
    const listener = (_event, info) => handler(info);
    ipcRenderer.on('updates:available', listener);
    return () => ipcRenderer.removeListener('updates:available', listener);
  },
  onUpdateStatus: (handler) => {
    const listener = (_event, msg) => handler(msg);
    ipcRenderer.on('updates:status', listener);
    return () => ipcRenderer.removeListener('updates:status', listener);
  },
  onUpdateState: (handler) => {
    const listener = (_event, state) => handler(state);
    ipcRenderer.on('updates:state', listener);
    return () => ipcRenderer.removeListener('updates:state', listener);
  },

  /** Expand toolbar BrowserView so systems dropdown paints above the dashboard. */
  setToolbarMenuOpen: (open) => ipcRenderer.invoke('toolbar:menu-open', !!open),
  openSystemsMenu: (anchor) => ipcRenderer.invoke('systems:menu-open', anchor || {}),
  closeSystemsMenu: () => ipcRenderer.invoke('systems:menu-close'),
  systemsMenuAction: (action, id) => ipcRenderer.invoke('systems:menu-action', action, id),
});
