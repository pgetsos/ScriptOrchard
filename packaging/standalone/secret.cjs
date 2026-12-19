const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("unlock", (value) =>
  ipcRenderer.send("orchard-unlock", value),
);
