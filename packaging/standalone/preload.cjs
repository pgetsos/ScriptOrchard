const { contextBridge, ipcRenderer } = require("electron");
const call = (command, ...args) =>
  ipcRenderer.invoke("orchard-desktop", command, ...args);
contextBridge.exposeInMainWorld("orchard", {
  updates: (value) => call("updates", value),
  getUpdate: (name) => call("getUpdate", name),
  jobDone: () => call("jobDone"),
  location: (action) => call("location", action),
  diagnostics: () => call("diagnostics"),
  settings: () => call("settings"),
  visit: (book, projects) => call("visit", book, projects),
  startup: (value) => call("startup", value),
  drafts: () => call("drafts"),
  showBackups: () => call("showBackups"),
  configure: (settings) => call("configure", settings),
  protect: () => call("protect"),
  exportKey: () => call("exportKey"),
  cancelIncoming: () => call("cancelIncoming"),
  importFile: (incoming) => call("import", incoming),
  journal: (book, data) => call("journal", book, data),
  listen: (listener) => {
    const receive = (_, command) => listener(command);
    ipcRenderer.on("orchard-command", receive);
    return () => ipcRenderer.removeListener("orchard-command", receive);
  },
});
