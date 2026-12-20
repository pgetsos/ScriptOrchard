// No IPC or local workspace access in remote pages.
require("electron").contextBridge.exposeInMainWorld(
  "orchardTemporarySession",
  true,
);
