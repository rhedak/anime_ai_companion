// Preload for the built-in browser's own top toolbar (never attached to web pages).
"use strict";

const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("anaicoBrowserBar", {
  back: () => ipcRenderer.send("browser-bar:back"),
  forward: () => ipcRenderer.send("browser-bar:forward"),
  reload: () => ipcRenderer.send("browser-bar:reload"),
  navigate: (url) => ipcRenderer.send("browser-bar:navigate", String(url || "")),
  stopAgent: () => ipcRenderer.send("browser-bar:stop-agent"),
  forget: () => ipcRenderer.send("browser-bar:forget"),
  closePane: () => ipcRenderer.send("browser-bar:close"),
  onState: (fn) => ipcRenderer.on("browser-bar:state", (_ev, state) => fn(state)),
});
