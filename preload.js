'use strict';

// Secure bridge between the sandboxed renderer and the main process.
// The renderer never gets Node access directly — only these named channels.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('shishgu', {
  isWireGuardInstalled: () => ipcRenderer.invoke('wg:installed'),
  listConfigs: () => ipcRenderer.invoke('config:list'),
  importConfig: () => ipcRenderer.invoke('config:import'),
  deleteConfig: (name) => ipcRenderer.invoke('config:delete', name),
  connect: (name) => ipcRenderer.invoke('vpn:connect', name),
  disconnect: (name) => ipcRenderer.invoke('vpn:disconnect', name),
  status: (name) => ipcRenderer.invoke('vpn:status', name),
  publicIp: () => ipcRenderer.invoke('net:publicip'),
  openConfigsFolder: () => ipcRenderer.invoke('app:open-configs'),
});
