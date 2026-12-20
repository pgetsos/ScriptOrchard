const { contextBridge, ipcRenderer } = require("electron");
const call = (command, ...args) =>
  ipcRenderer.invoke("orchard-desktop", command, ...args);
contextBridge.exposeInMainWorld("orchard", {
  settings: () => call("settings"),
  visit: (book, projects) => call("visit", book, projects),
  startup: (value) => call("startup", value),
  drafts: () => call("drafts"),
  showBackups: () => call("showBackups"),
  configure: (settings) => call("configure", settings),
  protect: () => call("protect"),
  exportKey: () => call("exportKey"),
  importFile: () => call("import"),
  journal: (book, data) => call("journal", book, data),
  listen: (listener) => {
    const receive = (_, command) => listener(command);
    ipcRenderer.on("orchard-command", receive);
    return () => ipcRenderer.removeListener("orchard-command", receive);
  },
});
