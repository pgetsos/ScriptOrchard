const { contextBridge, ipcRenderer } = require("electron");
// Electron wraps the message of a failed call. Keep only the part for people.
const call = (command, ...args) =>
  ipcRenderer.invoke("orchard-desktop", command, ...args).catch((error) => {
    throw Error(
      String(error.message).replace(
        /^Error invoking remote method '[^']*': (?:\w*Error: )?/,
        "",
      ),
    );
  });
contextBridge.exposeInMainWorld("orchard", {
  archive: (action) => call("archive", action),
  godot: (action) => call("godot", action),
  hosted: (address) => call("hosted", address),
  filePhrase: () => call("filePhrase"),
  bind: (book, token) => call("bind", book, token),
  linked: (book) => call("linked", book),
  writeBack: (book, data) => call("writeBack", book, data),
  install: (back) => call("install", back),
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
