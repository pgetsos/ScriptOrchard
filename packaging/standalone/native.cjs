const {
  BrowserWindow,
  ipcMain,
  dialog,
  shell,
  app,
  safeStorage,
} = require("electron");
const { join, dirname, basename } = require("node:path");
const fs = require("node:fs");
const { profile, write, read } = require("./profile.cjs");
const { checkWorkspaceKey } = require("./session.cjs");
function prompt(mode, smoke = false) {
  if (mode === "recover" || mode === "missing") return recover(mode);
  return new Promise((resolve, reject) => {
    const win = new BrowserWindow({
      width: 490,
      height: 425,
      resizable: false,
      show: !smoke,
      autoHideMenuBar: true,
      webPreferences: {
        // The editor only allows its loopback origin. Keep local prompts isolated.
        partition: "orchard-credentials",
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        preload: join(__dirname, "secret.cjs"),
      },
    });
    win.setMenu(null);
    win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    win.webContents.on("will-navigate", (e) => e.preventDefault());
    const submit = (event, value) => {
      if (
        event.sender !== win.webContents ||
        event.senderFrame !== win.webContents.mainFrame ||
        typeof value !== "string"
      )
        return;
      resolve(value);
      win.destroy();
    };
    ipcMain.on("orchard-unlock", submit);
    win.once("closed", () => {
      ipcMain.removeListener("orchard-unlock", submit);
      resolve(null);
    });
    win
      .loadFile(join(__dirname, "unlock.html"), { hash: mode })
      .then(async () => {
        if (smoke)
          await win.webContents.executeJavaScript(`
       for(const input of document.querySelectorAll("input"))input.value="Temporary smoke passphrase";
       document.querySelector("form").requestSubmit();
      `);
      })
      .catch((e) => {
        reject(e);
        if (!win.isDestroyed()) win.destroy();
      });
  });
}
async function recover(mode) {
  const missing = mode === "missing";
  const choice = await dialog.showMessageBox({
    type: "warning",
    message: missing
      ? "The workspace key is missing."
      : "Could not unlock this workspace.",
    detail: missing
      ? "Choose the original recovery key or the Preview 1 owner password file from your backup."
      : "Check the passphrase or unlock the desktop keyring and try again. You can also use your recovery key.",
    buttons: missing
      ? ["Quit", "Choose key file"]
      : ["Quit", "Choose key file", "Retry"],
    cancelId: 0,
    defaultId: missing ? 1 : 2,
  });
  if (choice.response === 2) return "retry";
  if (choice.response !== 1) return null;
  const result = await dialog.showOpenDialog({
    title: "Open workspace recovery key",
    properties: ["openFile"],
  });
  if (result.canceled) return null;
  const path = result.filePaths[0];
  if (fs.statSync(path).size > 256)
    throw Error("Choose a workspace recovery key.");
  return fs.readFileSync(path, "utf8").trim();
}
function createProfile(home, node, root) {
  const secure =
    safeStorage.isEncryptionAvailable() &&
    (process.platform !== "linux" ||
      [
        "kwallet",
        "kwallet5",
        "kwallet6",
        "gnome_libsecret",
        "gnome-libsecret",
      ].includes(safeStorage.getSelectedStorageBackend()));
  return profile(home, secure ? safeStorage : null, {
    root: join(root, "dist"),
    checkKey: checkWorkspaceKey(node, root),
    warn: (message) => void dialog.showMessageBox({ type: "warning", message }),
  });
}
function connect(editor, origin, home, vault, password, smoke) {
  const dirs = join(home, "directories.json");
  const updateDir = (purpose, file) =>
    write(dirs, { ...read(dirs), [purpose]: dirname(file) });
  const web = editor.webContents;
  let activeDraft;
  web.on("did-navigate", () => {
    activeDraft = undefined;
  });
  web.on("will-prevent-unload", (event) => {
    if (
      dialog.showMessageBoxSync(editor, {
        type: "warning",
        message: "Some edits have not been saved.",
        buttons: ["Keep writing", "Discard and close"],
        defaultId: 0,
        cancelId: 0,
      }) !== 1
    )
      return;
    try {
      if (activeDraft)
        vault.journal(activeDraft.book, { id: activeDraft.id, clear: true });
      activeDraft = undefined;
      event.preventDefault();
    } catch {
      dialog.showErrorBox(
        "Could not discard draft",
        "Check recovery folder permissions and try again.",
      );
    }
  });
  const command = (name) => web.send("orchard-command", name);
  ipcMain.handle("orchard-desktop", async (e, action, ...args) => {
    if (
      e.sender !== web ||
      e.senderFrame !== web.mainFrame ||
      new URL(e.senderFrame.url).origin !== origin
    )
      throw Error("Invalid desktop request.");
    switch (action) {
      case "settings":
        return vault.settings();
      case "journal": {
        const [book, data] = args;
        const result = vault.journal(book, data);
        if (data && !data.clear) activeDraft = { book, id: data.id };
        else if (
          data?.clear &&
          activeDraft?.book === book &&
          activeDraft.id === data.id
        )
          activeDraft = undefined;
        return result;
      }
      case "configure": {
        const [settings] = args;
        let target;
        if (settings.folderAction === "choose") {
          const choice = await dialog.showOpenDialog(editor, {
            title: "Choose a location for Script Orchard backups",
            properties: ["openDirectory", "createDirectory"],
          });
          if (choice.canceled) return null;
          target = join(choice.filePaths[0], "Script Orchard Backups");
        }
        return vault.configure(settings, target);
      }
      case "protect": {
        const settings = vault.settings();
        if (settings.lock) {
          const current = await prompt("unlock", smoke);
          if (!current) return settings;
          const confirmed = await vault.open(async (mode) =>
            mode === "unlock" ? current : null,
          );
          if (!confirmed) throw Error("Incorrect startup passphrase.");
          if (settings.system) {
            const result = await dialog.showMessageBox(editor, {
              message: "Use your operating system sign-in instead?",
              buttons: ["Cancel", "Use system sign-in", "Change passphrase"],
              cancelId: 0,
            });
            if (!result.response) return settings;
            if (result.response === 1) {
              vault.save(password);
              return vault.settings();
            }
          }
        }
        const phrase = await prompt("create", smoke);
        if (phrase) vault.save(password, phrase);
        return vault.settings();
      }
      case "exportKey": {
        const result = await dialog.showMessageBox(editor, {
          type: "warning",
          message: "Save a plain-text recovery key?",
          detail:
            "Anyone with this file and your data can unlock your credentials. Keep it separate from the workspace, in a secure location.",
          buttons: ["Cancel", "Choose location"],
          cancelId: 0,
          defaultId: 0,
        });
        if (result.response !== 1) return false;
        const choice = await dialog.showSaveDialog(editor, {
          defaultPath: "Script-Orchard-Recovery.txt",
          title: "Save recovery key to a new file",
        });
        if (choice.canceled) return false;
        fs.writeFileSync(choice.filePath, password + "\n", {
          flag: "wx",
          mode: 0o600,
          flush: true,
        });
        return true;
      }
      case "import": {
        const choice = await dialog.showOpenDialog(editor, {
          title: "Import into Script Orchard",
          defaultPath: read(dirs)?.open,
          properties: ["openFile"],
          filters: [
            {
              name: "Manuscripts and projects",
              extensions: ["docx", "zip", "json", "fountain"],
            },
          ],
        });
        if (choice.canceled) return null;
        const path = choice.filePaths[0],
          stat = fs.statSync(path);
        if (
          !stat.isFile() ||
          stat.size > 32 * 1024 * 1024 ||
          !/[.](docx|zip|json|fountain)$/i.test(path)
        )
          throw Error("Choose a supported file up to 32 MiB.");
        updateDir("open", path);
        return {
          name: basename(path),
          bytes: await fs.promises.readFile(path),
        };
      }
      default:
        throw Error("Unknown desktop command");
    }
  });
  web.session.on("will-download", (event, item, source) => {
    if (source !== web || new URL(item.getURL()).origin !== origin) {
      event.preventDefault();
      return;
    }
    const name = basename(item.getFilename());
    if (smoke) item.setSavePath(join(home, "test-download"));
    else
      item.setSaveDialogOptions({
        title: "Save a copy",
        defaultPath: join(read(dirs)?.save || app.getPath("documents"), name),
      });
    item.once("done", (_, state) => {
      if (state === "completed") updateDir("save", item.getSavePath());
      if (state === "interrupted" && !smoke)
        dialog.showErrorBox(
          "Export interrupted",
          "Check free space and try again.",
        );
    });
  });
  return [
    {
      label: "File",
      submenu: [
        {
          label: "Projects…",
          accelerator: "CmdOrCtrl+O",
          click: () => command("projects"),
        },
        {
          label: "Import…",
          accelerator: "CmdOrCtrl+Shift+I",
          click: () => command("import"),
        },
        {
          label: "Save",
          accelerator: "CmdOrCtrl+S",
          click: () => command("save"),
        },
        {
          label: "Save a copy…",
          accelerator: "CmdOrCtrl+Shift+S",
          click: () => command("copy"),
        },
        {
          label: "Export…",
          accelerator: "CmdOrCtrl+Shift+E",
          click: () => command("export"),
        },
        { type: "separator" },
        { role: "quit" },
      ],
    },
    {
      label: "Workspace",
      submenu: [
        {
          label: "Settings…",
          accelerator: "CmdOrCtrl+,",
          click: () => command("settings"),
        },
        { label: "Back up and restore…", click: () => command("backups") },
        { label: "Show local files", click: () => shell.openPath(home) },
        { label: "Revision history", click: () => command("history") },
      ],
    },
  ];
}
module.exports = { prompt, connect, createProfile };
