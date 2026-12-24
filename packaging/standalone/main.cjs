const {
  app,
  BrowserWindow,
  dialog,
  Menu,
  screen,
  session,
  shell,
} = require("electron");
const { join } = require("node:path");
const { existsSync, rmSync } = require("node:fs");
const { start, checkRuntime } = require("./session.cjs");
const { prompt, waiting, createProfile, connect } = require("./native.cjs");
const { localFile } = require("./requests.cjs");

const incoming = [];
function queueFile(args) {
  const file = args.slice(1).find((p) => localFile(p));
  if (!file) return;
  incoming.push(file);
  if (editor && !editor.isDestroyed())
    editor.webContents.send("orchard-command", "incoming");
}
const { locations, report } = require("./workspace.cjs");
const smoke =
  process.argv.some((arg) => /^--desktop-smoke(-recover)?$/.test(arg)) &&
  require("./smoke.cjs")(app);
app.enableSandbox();
// Matches the Start menu shortcut in desktop.iss, so Windows gives the taskbar
// button and notices the same name and icon.
if (process.platform === "win32")
  app.setAppUserModelId("io.github.pgetsos.ScriptOrchard");
let services,
  editor,
  closing = false;
let afterClose;
const workspace = {
  busy: false,
  get queued() {
    return !!afterClose;
  },
  queue(fn) {
    if (afterClose) throw Error("A change is already scheduled for exit.");
    afterClose = fn;
  },
  async run(fn) {
    if (this.busy || afterClose)
      throw Error("A workspace change is already in progress.");
    this.busy = true;
    try {
      return await fn();
    } finally {
      this.busy = false;
    }
  },
};
async function finish(code) {
  if (closing) return;
  closing = true;
  if (editor && !editor.isDestroyed()) editor.destroy();
  const clean = await services?.stop();
  if (!code && clean !== false && afterClose)
    try {
      await afterClose();
    } catch (e) {
      dialog.showErrorBox("Workspace unchanged", e.message);
      return app.exit(1);
    }
  app.exit(clean === false ? 1 : code);
}
function fail(error) {
  if (closing) return;
  if (smoke) console.error(error);
  else dialog.showErrorBox("Script Orchard could not run", error.message);
  void finish(1);
}
function secureSession(ses, origin, headers) {
  ses.webRequest.onBeforeRequest((details, done) => {
    const url = new URL(details.url);
    if (smoke && smoke.holds(details)) return done({ cancel: true });
    done({ cancel: url.origin !== origin && url.protocol !== "data:" });
  });
  ses.webRequest.onBeforeSendHeaders((details, done) => {
    if (new URL(details.url).origin !== origin) return done({});
    done({ requestHeaders: { ...details.requestHeaders, ...headers } });
  });
  ses.setPermissionCheckHandler(
    (_wc, permission, requestingOrigin, details) =>
      permission === "media" &&
      requestingOrigin === origin &&
      details.mediaType === "audio",
  );
  ses.setPermissionRequestHandler(async (wc, permission, done, details) => {
    if (
      permission !== "media" ||
      wc !== editor?.webContents ||
      !details.isMainFrame ||
      details.mediaTypes?.join() !== "audio"
    )
      return done(false);
    const answer = await dialog.showMessageBox(editor, {
      message: "Allow Script Orchard to record voice using your microphone?",
      buttons: ["Cancel", "Allow recording"],
      defaultId: 0,
      cancelId: 0,
    });
    done(answer.response === 1);
  });
}
async function launch() {
  const root = join(process.resourcesPath, "workspace");
  const userData = app.getPath("userData");
  const paths = locations(userData, root);
  let home;
  try {
    home = paths.active();
  } catch (error) {
    if (
      smoke ||
      dialog.showMessageBoxSync({
        type: "warning",
        message: "Cannot access your workspace",
        detail: error.message,
        buttons: ["Quit", "Use default workspace"],
        defaultId: 0,
        cancelId: 0,
      }) !== 1
    )
      throw error;
    home = paths.choose(null);
  }
  const node = join(
    process.resourcesPath,
    "runtime",
    process.platform === "win32" ? "node.exe" : "node",
  );
  checkRuntime(node);
  const version = app.getVersion();
  workspace.archive = (options) =>
    require("./library.cjs").runArchive(node, root, {
      home,
      userData,
      root: join(root, "dist"),
      version,
      ...options,
    });
  // A large workspace on a slow disk can take minutes, above all after an
  // update. That is no reason to give up, but it needs saying.
  const progress = waiting();
  if (
    existsSync(join(home, "workspace", "writer.sqlite")) &&
    require("./profile.cjs").read(join(home, "desktop-version.json"))
      ?.version !== version
  )
    await workspace.archive({ action: "upgrade" });
  if (progress.signal.aborted) return finish(0);
  paths.begin(home);
  const vault = createProfile(home, node, root);
  const challenge = smoke
    ? async (mode) => {
        if (mode !== "create" && mode !== "unlock")
          throw Error("Unexpected smoke prompt");
        return prompt(mode, smoke);
      }
    : (mode) => progress.during(() => prompt(mode));
  const password = await vault.open(challenge);
  if (!password && smoke) throw Error("Smoke profile was not unlocked");
  if (!password || progress.signal.aborted) return finish(0);
  if (
    smoke &&
    (await createProfile(home, node, root).open(challenge)) !== password
  )
    throw Error("Credential persistence failed");
  services = await start({
    root,
    node,
    home,
    password,
    settings: vault.settings(),
    godot: vault.choice("godot"),
    signal: progress.signal,
    prompt: challenge,
    onFailure: (error) => {
      report(userData, app.getVersion(), "backend");
      fail(error);
    },
  });
  progress.done();
  if (!services && smoke) throw Error("Smoke session was not started");
  if (!services) return finish(0);
  paths.initialized(home);
  // Earlier versions asked where to write in a separate window at startup.
  const chooser = join(userData, "choose-at-start");
  if (existsSync(chooser)) {
    vault.startup("projects");
    rmSync(chooser, { force: true });
  }
  require("./profile.cjs").write(join(home, "desktop-version.json"), {
    version,
  });
  const { origin, headers, cookie } = services;
  const ses = session.defaultSession;
  secureSession(ses, origin, headers);
  // Electron fetches missing spelling dictionaries from Google by itself. Stop
  // that unless the person allowed it under Workspace. Scenes do not need it.
  if (!vault.choice("dictionaries"))
    ses.setSpellCheckerDictionaryDownloadURL("http://127.0.0.1:1/");
  // Never leave an authenticated cookie behind on a reusable localhost port.
  headers.Cookie = "nw_session=" + cookie;
  await ses.clearStorageData({
    origin,
    storages: ["serviceworkers", "cachestorage", "cookies"],
  });
  editor = new BrowserWindow({
    width: 1340,
    height: 890,
    ...vault.windowBounds(screen.getAllDisplays().map((d) => d.workArea)),
    minWidth: 740,
    minHeight: 540,
    title: "Script Orchard",
    icon: join(
      root,
      process.platform === "win32"
        ? "packaging/standalone/icon.ico"
        : "server/icon-512.png",
    ),
    backgroundColor: "#faf9f5",
    show: false,
    webPreferences: {
      sandbox: true,
      spellcheck: true,
      preload: join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      webviewTag: false,
    },
  });
  editor.webContents.on("context-menu", (_, params) => {
    if (!params.isEditable) return;
    const suggestions = params.dictionarySuggestions.map((word) => ({
      label: word,
      click: () => editor.webContents.replaceMisspelling(word),
    }));
    if (params.misspelledWord)
      for (const where of ["project", "general"])
        suggestions.push({
          label: "Add to " + where + " dictionary",
          click: () => {
            const word = params.misspelledWord;
            // The editor keeps the word. The system also learns general ones.
            if (where === "general") ses.addWordToSpellCheckerDictionary(word);
            editor.webContents.send(
              "orchard-command",
              "dictionary:" + where + ":" + word,
            );
          },
        });
    Menu.buildFromTemplate([
      ...suggestions,
      { role: "cut" },
      { role: "copy" },
      { role: "paste" },
      { role: "selectAll" },
    ]).popup({ window: editor });
  });
  if (vault.maximized()) editor.maximize();
  editor.on("close", (e) => {
    if (workspace.busy) {
      e.preventDefault();
      dialog.showErrorBox(
        "Workspace busy",
        "Wait for the current operation to finish.",
      );
      return;
    }
    try {
      vault.saveWindow(editor.getNormalBounds(), editor.isMaximized());
    } catch {
      if (!smoke) console.warn("Could not remember the window layout.");
    }
  });
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      // macOS shows the first menu under the name of the program.
      ...(process.platform === "darwin" ? [{ role: "appMenu" }] : []),
      ...connect(
        editor,
        origin,
        home,
        vault,
        password,
        smoke,
        incoming,
        workspace,
        services,
      ),
      { role: "editMenu" },
      {
        label: "View",
        submenu: [
          { role: "resetZoom" },
          { role: "zoomIn" },
          { role: "zoomOut" },
          { role: "togglefullscreen" },
        ],
      },
    ]),
  );
  const web = editor.webContents;
  web.setWindowOpenHandler(({ url }) => {
    const target = new URL(url);
    if (
      target.origin === origin &&
      ["/license.txt", "/godot-license.txt"].includes(target.pathname)
    )
      void shell.openPath(join(root, "dist", target.pathname.slice(1)));
    return { action: "deny" };
  });
  web.on("will-navigate", (event, url) => {
    if (new URL(url).origin !== origin) event.preventDefault();
  });
  web.on("render-process-gone", (_, details) => {
    report(userData, app.getVersion(), "renderer");
    if (smoke && smoke.interrupted(details)) {
      // Let Chromium finish dispatching the event before destroying its window.
      setImmediate(() => void finish(0));
      return;
    }
    fail(
      Error("The editor stopped. Reopen Script Orchard to recover saved work."),
    );
  });
  // Until something is written, open the start page instead of a blank project.
  const destination =
    !smoke &&
    !vault.pendingBook() &&
    (services.untouched || !existsSync(join(home, "desktop.json")))
      ? "/#/projects"
      : vault.destination(services.books);
  if (
    smoke &&
    smoke.recovering &&
    (destination !== "/?book=main" || vault.settings().startup !== "projects")
  )
    throw Error("Restart did not find the interrupted book");
  await editor.loadURL(origin + destination);
  if (!smoke) return editor.show();
  await smoke.run({
    web,
    origin,
    home,
    vault,
    unlockAgain: async () =>
      (await createProfile(home, node, root).open(challenge)) === password,
    fail,
    finish,
  });
}
if (!app.requestSingleInstanceLock()) app.exit(0);
else {
  if (!smoke) queueFile(process.argv);
  app.on("second-instance", (_, args) => {
    if (editor?.isDestroyed()) {
      const current = BrowserWindow.getAllWindows().find(
        (w) => !w.isDestroyed(),
      );
      current?.restore();
      current?.focus();
      dialog.showMessageBoxSync({
        message: "Open local files in the local workspace",
        detail:
          "Close the hosted windows, then open the project again. Local files are never sent to the hosted server.",
      });
      return;
    }
    if (!smoke) queueFile(args);
    if (editor && !editor.isDestroyed()) {
      editor.restore();
      editor.focus();
    }
  });
  app.on("window-all-closed", () => {
    if (editor?.isDestroyed()) void finish(0);
  });
  app.on("will-quit", (event) => {
    event.preventDefault();
    void finish(0);
  });
  app
    .whenReady()
    .then(launch)
    .catch((e) => {
      report(app.getPath("userData"), app.getVersion(), "startup");
      fail(e);
    });
}
