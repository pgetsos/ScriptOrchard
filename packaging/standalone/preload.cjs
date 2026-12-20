const { contextBridge, ipcRenderer } = require("electron");
const call = (command, ...args) =>
  ipcRenderer.invoke("orchard-desktop", command, ...args);
contextBridge.exposeInMainWorld("orchard", {
  settings: () => call("settings"),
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
