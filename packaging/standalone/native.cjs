const policy = require("./policy.json");
const {
  Notification,
  BrowserWindow,
  ipcMain,
  Menu,
  dialog,
  shell,
  app,
  safeStorage,
  nativeTheme,
} = require("electron");
const { join, dirname, basename } = require("node:path");
const fs = require("node:fs");
const { profile, write, read } = require("./profile.cjs");
const { checkWorkspaceKey } = require("./session.cjs");
const { checkRequest, localFile } = require("./requests.cjs");
/** A small window of our own, apart from the editor. */
function panel(options) {
  const win = new BrowserWindow({
    width: 490,
    height: 425,
    resizable: false,
    show: false,
    autoHideMenuBar: true,
    backgroundColor: nativeTheme.shouldUseDarkColors ? "#191a1e" : "#faf9f5",
    webPreferences: {
      // The editor only allows its loopback origin. Keep local prompts isolated.
      partition: "orchard-credentials",
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      preload: join(__dirname, "secret.cjs"),
    },
    ...options,
  });
  win.setMenu(null);
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.webContents.on("will-navigate", (e) => e.preventDefault());
  return win;
}
/**
 * Says that the workspace is still opening, once that takes a while. Closing
 * the window cancels through `signal`. It hides while a prompt is open.
 */
function waiting(delay = 1500) {
  const cancel = new AbortController();
  let win, timer;
  function hide() {
    clearTimeout(timer);
    const old = win;
    win = undefined;
    if (old && !old.isDestroyed()) old.destroy();
  }
  function later() {
    timer = setTimeout(() => {
      const mine = (win = panel({ height: 270 }));
      mine.once("closed", () => {
        if (win === mine) cancel.abort();
      });
      mine
        .loadFile(join(__dirname, "unlock.html"), { hash: "wait" })
        .then(() => {
          if (win === mine) mine.show();
        })
        .catch(() => {});
    }, delay);
  }
  later();
  return {
    signal: cancel.signal,
    done: hide,
    async during(work) {
      hide();
      try {
        return await work();
      } finally {
        later();
      }
    },
  };
}
function prompt(mode, smoke = false, parent) {
  if (mode === "recover" || mode === "missing") return recover(mode);
  return new Promise((resolve, reject) => {
    // Attached to the editor, unless the workspace is still locked.
    const win = panel(parent && !smoke ? { parent, modal: true } : {});
    const submit = (event, value) => {
      if (
        event.sender !== win.webContents ||
        event.senderFrame !== win.webContents.mainFrame ||
        typeof value !== "string" ||
        value.length > 1024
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
        if (!smoke) win.show();
        else await smoke.answer(win.webContents);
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
async function hosted(input, { show = true } = {}) {
  const origin = require("./library.cjs").hostedOrigin(input);
  const win = new BrowserWindow({
    width: 1320,
    height: 890,
    title: origin,
    show: false,
    webPreferences: {
      preload: join(__dirname, "hosted.cjs"),
      partition:
        "hosted-" +
        require("node:crypto")
          .createHash("sha256")
          .update(origin)
          .digest("hex"),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true,
    },
  });
  win.setMenu(null);
  const wc = win.webContents;
  wc.on("will-prevent-unload", (event) => {
    if (
      dialog.showMessageBoxSync(win, {
        type: "warning",
        message: "Leave this hosted workspace?",
        detail:
          "Unsaved changes will be lost. This window has no offline storage.",
        buttons: ["Keep writing", "Discard changes"],
        defaultId: 0,
        cancelId: 0,
      }) === 1
    )
      event.preventDefault();
  });
  wc.on("page-title-updated", (e) => e.preventDefault());
  wc.setWindowOpenHandler(() => ({ action: "deny" }));
  wc.session.setPermissionRequestHandler((_w, _p, done) => done(false));
  wc.session.setPermissionCheckHandler(() => false);
  wc.session.webRequest.onBeforeRequest((request, done) => {
    const u = new URL(request.url);
    done({
      cancel:
        // Older servers also require this worker before enabling offline writing.
        u.pathname === "/sw.js" ||
        (u.origin !== origin &&
          !(u.protocol === "data:" && request.resourceType !== "mainFrame")),
    });
  });
  wc.on("will-navigate", (e, url) => {
    if (new URL(url).origin !== origin) e.preventDefault();
  });
  try {
    await win.loadURL(origin);
    if (show) win.show();
    return win;
  } catch {
    if (!win.isDestroyed()) win.destroy();
    throw Error("Could not reach " + origin);
  }
}
function manageWorkspace(editor, workspace, password, action) {
  const ask = (mode) => prompt(mode, false, editor);
  return workspace.run(async () => {
    if (action === "export") {
      const choice = await dialog.showSaveDialog(editor, {
        title: "Save encrypted workspace to a new file",
        defaultPath:
          "Orchard-" + new Date().toISOString().slice(0, 10) + ".orchardbackup",
      });
      if (choice.canceled) return;
      const phrase = await ask("archive");
      if (!phrase) return;
      await workspace.archive({
        action,
        phrase,
        password,
        target: choice.filePath,
      });
      // i18n
      return "Encrypted workspace saved.";
    }
    if (action !== "restore" && action !== "move")
      throw Error("Unknown action");
    let file, phrase;
    if (action === "restore") {
      const result = await dialog.showOpenDialog(editor, {
        title: "Open a trusted workspace backup",
        properties: ["openFile"],
        filters: [
          { name: "Encrypted workspace", extensions: ["orchardbackup"] },
        ],
      });
      if (result.canceled) return;
      file = result.filePaths[0];
      phrase = await ask("restore");
      if (!phrase) return;
    }
    const dest = await dialog.showOpenDialog(editor, {
      title: "Choose a new parent folder without a ScriptOrchard subfolder",
      properties: ["openDirectory", "createDirectory"],
    });
    if (dest.canceled) return;
    const target = dest.filePaths[0];
    if (fs.existsSync(join(target, "ScriptOrchard")))
      throw Error("Choose a new location without a ScriptOrchard subfolder.");
    if (action === "restore") {
      await workspace.archive({ action, phrase, file, target });
      // i18n
      return "Restored separately. Reopen Desktop and use your backup passphrase.";
    }
    workspace.queue(() => workspace.archive({ action, target, password }));
    // i18n
    return "The workspace will be copied and switched when you quit. Keep the original until you verify the new copy.";
  });
}
function prepareInstaller({
  editor,
  workspace,
  back,
  asset,
  current,
  release,
  format,
  updates,
  updateFile,
  version,
}) {
  return workspace.run(async () => {
    if (!asset || !current) throw Error("Check for verified packages first.");
    if (
      dialog.showMessageBoxSync(editor, {
        type: "warning",
        message:
          (back ? "Roll back to " : "Install ") +
          release.version +
          " when you quit?",
        detail:
          (updates.trusted()
            ? "The package is signed by Script Orchard."
            : "Only proceed if you trust the GitHub release. The package is checked against its GitHub digest, but this build does not check signatures.") +
          " A workspace snapshot will be kept. Older releases may require an earlier workspace.",
        buttons: ["Cancel", "Install on exit"],
        defaultId: 0,
        cancelId: 0,
      }) !== 1
    )
      return false;
    const image = process.env.APPIMAGE;
    const dir =
      format === ".AppImage"
        ? dirname(image)
        : fs.mkdtempSync(join(app.getPath("userData"), "installer-"));
    const path = join(
      dir,
      format === ".AppImage"
        ? ".orchard-" + require("node:crypto").randomUUID() + ".AppImage"
        : asset.name,
    );
    await updates.download(asset, path);
    workspace.queue(async () => {
      await updates.validateAsset(asset, path);
      await workspace.archive({
        action: "upgrade",
        version: release.version,
      });
      if (format === ".AppImage")
        await updates.replaceAppImage(image, path, asset, current);
      else
        await new Promise((resolve, reject) => {
          const child = require("node:child_process").spawn(
            path,
            ["/SILENT", "/NORESTART", "/NOCLOSEAPPLICATIONS"],
            { stdio: "ignore", detached: true, windowsHide: true },
          );
          child.on("error", reject);
          child.once("spawn", () => {
            child.unref();
            resolve();
          });
        });
      write(updateFile, { ...read(updateFile), previous: version });
    });
    return true;
  });
}
function connect(
  editor,
  origin,
  home,
  vault,
  password,
  smoke,
  incoming,
  workspace,
  services,
) {
  const links = require("./library.cjs").projectFiles();
  const favorites = join(home, "pinned.json"),
    fileList = join(home, "recent-files.json");
  let currentBook;
  const pinList = () => {
    const ids = read(favorites);
    return Array.isArray(ids)
      ? ids.filter((x) => typeof x === "string").slice(0, 8)
      : [];
  };
  let recentFiles = [];
  try {
    recentFiles = (read(fileList) || [])
      .filter((p) => localFile(p, ["scriptorchard"]))
      .slice(0, 8);
  } catch {}
  const fileMenu = Array.from({ length: 8 }, (_, i) => ({
    id: "portable-" + i,
    visible: !!recentFiles[i],
    label: basename(recentFiles[i] || "Project").replaceAll("&", "&&"),
    click: () => {
      if (recentFiles[i]) {
        incoming.push(recentFiles[i]);
        command("incoming");
      }
    },
  }));
  function rememberFile(path) {
    recentFiles = [path, ...recentFiles.filter((p) => p !== path)].slice(0, 8);
    write(fileList, recentFiles);
    for (const [i, p] of recentFiles.entries()) {
      const item = Menu.getApplicationMenu()?.getMenuItemById("portable-" + i);
      if (item) {
        item.label = basename(p).replaceAll("&", "&&");
        item.visible = true;
      }
    }
  }
  const backupFolder = vault.settings().folder;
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
  let recent = [];
  const recentMenu = Array.from({ length: 8 }, (_, index) => ({
    id: "recent-" + index,
    label: "Project " + (index + 1),
    visible: false,
    click: () => {
      if (recent[index]) command("open:" + recent[index]);
    },
  }));
  function refreshRecent(book, projects) {
    if (!Array.isArray(projects)) throw Error("Invalid projects");
    const names = new Map(
      projects.map((p) => [
        p.id,
        String(p.title || "Untitled project")
          .replace(/[\r\n\t]/g, " ")
          .slice(0, 100)
          .replaceAll("&", "&&"),
      ]),
    );
    if (!names.has(book)) throw Error("Project unavailable");
    currentBook = book;
    // The blank project of a new workspace is not something to go back to.
    for (const p of projects) if (p.untouched) names.delete(p.id);
    const pins = pinList().filter((id) => names.has(id));
    recent = [...new Set([...pins, ...vault.visit(book)])]
      .filter((id) => id !== book && names.has(id))
      .slice(0, 8);
    const menu = Menu.getApplicationMenu();
    menu.getMenuItemById("pin-current").label = pins.includes(book)
      ? "Unpin project"
      : "Pin project";
    for (const [index, item] of recentMenu.entries()) {
      const slot = menu.getMenuItemById(item.id);
      if (recent[index])
        slot.label =
          (pins.includes(recent[index]) ? "★ " : "") + names.get(recent[index]);
      slot.visible = !!recent[index];
    }
    menu.getMenuItemById("recent").enabled = recent.length > 0;
    return recent;
  }
  async function showBackups() {
    fs.mkdirSync(backupFolder, { recursive: true, mode: 0o700 });
    const message = await shell.openPath(backupFolder);
    if (message) throw Error("Could not open the active backup folder.");
  }
  async function systemDictionaries() {
    const allowed = !!vault.choice("dictionaries");
    const result = await dialog.showMessageBox(editor, {
      message: allowed
        ? "Script Orchard may download a system spelling dictionary."
        : "Allow downloads of a system spelling dictionary?",
      detail:
        "Scenes are checked with dictionaries that are part of Script Orchard. Titles, notes and other fields can use one for the language of your system. It comes from Google’s servers, which see your internet address but none of your writing. The change applies after a restart.",
      buttons: ["Cancel", allowed ? "Stop downloads" : "Allow downloads"],
      defaultId: 0,
      cancelId: 0,
    });
    if (result.response === 1) vault.choice("dictionaries", !allowed);
  }
  const updates = require("./updates.cjs");
  const version = app.getVersion();
  const updateFile = join(home, "updates.json");
  let update, installed, rollback, problem;
  if (!smoke) updates.tidy(app.getPath("userData"), process.env.APPIMAGE);
  // A damaged key also counts as signed: it refuses every update.
  let signatures = true;
  try {
    signatures = !!updates.trusted();
  } catch {}
  const format =
    process.platform === "win32"
      ? "-Setup.exe"
      : process.env.APPIMAGE?.endsWith(".AppImage")
        ? ".AppImage"
        : null;
  const installer = (release) =>
    format && release?.assets.find((a) => a.name.endsWith(format));
  const updateInfo = () => ({
    current: version,
    installable: !!installer(installed) && !!installer(update),
    rollback:
      installer(installed) && installer(rollback)
        ? rollback.version
        : undefined,
    version: update?.version,
    signatures,
    problem,
    files: update?.assets.map((a) => a.name) || [],
    automatic: (() => {
      try {
        return read(updateFile)?.automatic !== false;
      } catch {
        return false;
      }
    })(),
  });
  async function checkUpdates() {
    const info = await updates.check(version, read(updateFile)?.previous);
    update = info.available;
    installed = info.installed;
    rollback = info.rollback;
    problem = info.problem;
    if (update) command("available");
    return updateInfo();
  }
  if (!smoke) {
    const automatic = () => {
      if (updateInfo().automatic) void checkUpdates().catch(() => {});
    };
    web.once("did-finish-load", automatic);
    setInterval(automatic, 86400000).unref();
  }
  ipcMain.handle("orchard-desktop", async (e, action, ...args) => {
    if (
      e.sender !== web ||
      e.senderFrame !== web.mainFrame ||
      new URL(e.senderFrame.url).origin !== origin
    )
      throw Error("Invalid desktop request.");
    checkRequest(action, args);
    switch (action) {
      case "archive":
        return manageWorkspace(editor, workspace, password, args[0]);
      case "location": {
        if (args[0] && (workspace.busy || workspace.queued))
          throw Error("Wait for the current operation.");
        const paths = require("./workspace.cjs").locations(
          app.getPath("userData"),
          join(process.resourcesPath, "workspace"),
        );
        if (args[0] === "default") return paths.choose(null);
        if (args[0] !== "choose") return home;
        const choice = await dialog.showOpenDialog(editor, {
          title:
            "Choose a parent folder for a separate ScriptOrchard workspace",
          properties: ["openDirectory", "createDirectory"],
        });
        return choice.canceled ? null : paths.choose(choice.filePaths[0]);
      }
      case "diagnostics": {
        const file = await dialog.showSaveDialog(editor, {
          title: "Save local diagnostic report",
          defaultPath: "ScriptOrchard-diagnostics.json",
        });
        if (file.canceled) return false;
        const report = require("./workspace.cjs").report(
          app.getPath("userData"),
          version,
        );
        await fs.promises.writeFile(
          file.filePath,
          JSON.stringify(report, null, 2),
          { flag: "wx", mode: 0o600 },
        );
        return true;
      }
      case "updates": {
        if (args[0] === "check") return checkUpdates();
        if (typeof args[0] === "boolean")
          write(updateFile, { ...read(updateFile), automatic: args[0] });
        return updateInfo();
      }
      case "install": {
        const back = args[0] === true,
          release = back ? rollback : update;
        return prepareInstaller({
          editor,
          workspace,
          back,
          asset: installer(release),
          current: installer(installed),
          release,
          format,
          updates,
          updateFile,
          version,
        });
      }
      case "getUpdate": {
        const asset = update?.assets.find((a) => a.name === args[0]);
        if (!asset) throw Error("Check for updates again.");
        const target = await dialog.showSaveDialog(editor, {
          title: "Save verified update to a new file",
          defaultPath: join(app.getPath("downloads"), asset.name),
        });
        if (target.canceled) return false;
        await updates.download(asset, target.filePath);
        return true;
      }
      case "jobDone":
        if (Notification.isSupported())
          new Notification({
            title: "Script Orchard",
            body: "New results are ready in Workshop.",
          }).show();
        return;
      case "visit":
        return refreshRecent(args[0], args[1]);
      case "startup":
        return vault.startup(args[0]);
      case "drafts":
        return vault.drafts();
      case "showBackups":
        return showBackups();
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
          const current = await prompt("unlock", smoke, editor);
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
        const phrase = await prompt("create", smoke, editor);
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
      case "godot": {
        if (args[0] === "choose") {
          const choice = await dialog.showOpenDialog(editor, {
            title: "Choose the folder of your Godot project",
            defaultPath: vault.choice("godot"),
            properties: ["openDirectory"],
          });
          if (choice.canceled) return vault.choice("godot") ?? null;
          const [folder] = choice.filePaths;
          const project = join(folder, "project.godot");
          if (!fs.statSync(project, { throwIfNoEntry: false })?.isFile())
            throw Error("Choose the folder that contains project.godot.");
          vault.choice("godot", folder);
          await services.godot(folder);
        } else if (args[0] === "forget") {
          vault.choice("godot", null);
          await services.godot(null);
        }
        return vault.choice("godot") ?? null;
      }
      case "hosted":
        await hosted(args[0]);
        return;
      case "filePhrase":
        return prompt("restore", false, editor);
      case "bind":
        return links.bind(args[0], args[1]);
      case "linked": {
        const link = links.source(args[0]);
        return link
          ? {
              name: link.name,
              locked: link.locked,
              original: link.locked ? link.data : undefined,
            }
          : null;
      }
      case "writeBack": {
        const link = links.source(args[0]);
        if (!link) throw Error("Reopen the original file to save back.");
        if (
          dialog.showMessageBoxSync(editor, {
            message: "Update this portable project?",
            detail: link.path + "\nThe previous version will remain beside it.",
            buttons: ["Cancel", "Save to file"],
            defaultId: 0,
            cancelId: 0,
          }) !== 1
        )
          return null;
        return links.writeBack(args[0], args[1]);
      }
      case "cancelIncoming":
        incoming.shift();
        return;
      case "import": {
        let path;
        if (args[0] === true) {
          path = incoming.shift();
          if (!path) return null;
          const option = await dialog.showMessageBox(editor, {
            message: "Preview this file in Script Orchard?",
            detail: path,
            buttons: ["Cancel", "Preview"],
            defaultId: 1,
            cancelId: 0,
          });
          if (option.response !== 1) return null;
        } else {
          const choice = await dialog.showOpenDialog(editor, {
            title: "Import into Script Orchard",
            defaultPath: read(dirs)?.open,
            properties: ["openFile"],
            filters: [
              {
                name: "Manuscripts and projects",
                extensions: policy.extensions,
              },
            ],
          });
          if (choice.canceled) return null;
          path = choice.filePaths[0];
        }
        const stat = fs.lstatSync(path);
        if (
          !stat.isFile() ||
          stat.size >
            (path.toLowerCase().endsWith(".scriptorchard")
              ? policy.portableLimit
              : policy.importLimit) ||
          !policy.extensions.some((ext) =>
            path.toLowerCase().endsWith("." + ext),
          )
        )
          throw Error(
            "Choose a supported file up to 32 MiB or a portable project up to 128 MiB.",
          );
        updateDir("open", path);
        const bytes = await fs.promises.readFile(path);
        if (/\.scriptorchard$/i.test(path)) {
          rememberFile(path);
          return {
            name: basename(path),
            bytes,
            token: links.preview(path, bytes),
          };
        }
        return { name: basename(path), bytes };
      }
      default:
        throw Error("Unknown desktop command");
    }
  });
  web.session.on("will-download", (event, item, source) => {
    if (source !== web || new URL(item.getURL()).origin !== origin) {
      /* Only editor exports. */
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
          id: "recent",
          label: "Recent projects",
          enabled: false,
          submenu: recentMenu,
        },
        {
          label: "Recent files",
          submenu: fileMenu,
        },
        {
          id: "pin-current",
          label: "Pin project",
          click: () => {
            if (!currentBook) return;
            const ids = pinList();
            const pinned = ids.includes(currentBook);
            write(
              favorites,
              pinned
                ? ids.filter((id) => id !== currentBook)
                : [currentBook, ...ids].slice(0, 8),
            );
            command("refreshRecent");
          },
        },
        {
          label: "Connect to hosted workspace…",
          click: () => command("hosted"),
        },
        {
          label: "Save to linked project file…",
          accelerator: "CmdOrCtrl+Shift+P",
          click: () => command("writeBack"),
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
        {
          label: "Export manuscript",
          submenu: [
            { label: "Word (.docx)…", click: () => command("export:word") },
            { label: "PDF…", click: () => command("export:pdf") },
            { label: "EPUB…", click: () => command("export:epub") },
            { label: "Markdown…", click: () => command("export:manuscript") },
          ],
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
        {
          label: "Back up now",
          accelerator: "CmdOrCtrl+Shift+B",
          click: () => command("backupNow"),
        },
        { label: "Show backup folder", click: () => command("showBackups") },
        { label: "Recovery drafts…", click: () => command("recovery") },
        { label: "Back up and restore…", click: () => command("backups") },
        // macOS has its own dictionaries.
        ...(process.platform === "darwin"
          ? []
          : [
              {
                label: "Spelling in other fields…",
                click: () => void systemDictionaries(),
              },
            ]),
        { label: "Show local files", click: () => shell.openPath(home) },
        { label: "Revision history", click: () => command("history") },
      ],
    },
  ];
}
module.exports = { hosted, prompt, waiting, connect, createProfile };
