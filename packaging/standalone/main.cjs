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
const { mkdirSync, existsSync, rmSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { start } = require("./session.cjs");
const { prompt, createProfile, connect } = require("./native.cjs");

const policy = require("./policy.json");
const incoming = [];
function queueFile(args) {
  const file = args
    .slice(1)
    .find(
      (p) =>
        require("node:path").isAbsolute(p) &&
        !p.startsWith("\\\\") &&
        policy.extensions.some((ext) => p.toLowerCase().endsWith("." + ext)),
    );
  if (!file) return;
  incoming.push(file);
  if (editor && !editor.isDestroyed())
    editor.webContents.send("orchard-command", "incoming");
}
const { locations, report } = require("./workspace.cjs");
const recovering = process.argv.includes("--desktop-smoke-recover");
const smoke = recovering || process.argv.includes("--desktop-smoke");
if (smoke) {
  const id = process.env.ORCHARD_SMOKE_ID;
  if (!/^[a-f0-9-]{36}$/.test(id))
    throw Error("Set ORCHARD_SMOKE_ID to a new UUID for each smoke test.");
  const dir = join(tmpdir(), "orchard-smoke-" + id);
  if (!recovering) mkdirSync(dir, { mode: 0o700 });
  else if (!existsSync(join(dir, "local/owner.key")))
    throw Error("Missing first-launch smoke profile");
  app.setPath("userData", dir);
}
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
    // Hold off autosave while the packaged test interrupts a real edit.
    if (
      smoke &&
      !recovering &&
      details.method === "PUT" &&
      url.pathname === "/api/project"
    )
      return done({ cancel: true });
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
async function checkHostedSession() {
  // Check the packaged preload in a separate, disposable origin without any
  // real server or credentials.
  const server = require("node:http").createServer((_request, response) => {
    response.setHeader("Content-Type", "text/html");
    response.end("<!doctype html><title>Hosted test</title>");
  });
  server.listen(0, "127.0.0.1");
  let remote;
  try {
    await require("node:events").once(server, "listening");
    remote = await require("./native.cjs").hosted(
      "http://127.0.0.1:" + server.address().port,
      { show: false },
    );
    const web = remote.webContents;
    if (
      web.session.isPersistent() ||
      !(await web.executeJavaScript(
        'window.orchardTemporarySession === true && typeof window.orchard === "undefined" && typeof window.require === "undefined"',
      ))
    )
      throw Error("Hosted window isolation failed");
    console.log("Hosted session isolation verified");
  } finally {
    remote?.destroy();
    server.close();
  }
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
  const version = app.getVersion();
  workspace.archive = (options) =>
    require("./library.cjs").runArchive(node, root, {
      home,
      userData,
      root: join(root, "dist"),
      version,
      ...options,
    });
  if (
    existsSync(join(home, "workspace", "writer.sqlite")) &&
    require("./profile.cjs").read(join(home, "desktop-version.json"))
      ?.version !== version
  )
    await workspace.archive({ action: "upgrade" });
  paths.begin(home);
  const vault = createProfile(home, node, root);
  const challenge = smoke
    ? async (mode) => {
        if (mode !== "create" && mode !== "unlock")
          throw Error("Unexpected smoke prompt");
        return prompt(mode, true);
      }
    : prompt;
  const password = await vault.open(challenge);
  if (!password && smoke) throw Error("Smoke profile was not unlocked");
  if (!password) return finish(0);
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
    prompt: challenge,
    onFailure: (error) => {
      report(userData, app.getVersion(), "backend");
      fail(error);
    },
  });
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
      ...connect(
        editor,
        origin,
        home,
        vault,
        password,
        smoke,
        incoming,
        workspace,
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
  let interruptTimer;
  web.on("render-process-gone", (_, details) => {
    report(userData, app.getVersion(), "renderer");
    if (interruptTimer && details.reason !== "clean-exit") {
      clearTimeout(interruptTimer);
      console.log(
        "Desktop smoke observed renderer termination",
        details.reason,
      );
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
    recovering &&
    (destination !== "/?book=main" || vault.settings().startup !== "projects")
  )
    throw Error("Restart did not find the interrupted book");
  await editor.loadURL(origin + destination);
  if (!smoke) return editor.show();
  const owner = await web.executeJavaScript(
    `fetch("/api/workspace").then(r=>r.json()).then(w=>w?.user?.role)`,
  );
  if (
    owner !== "owner" ||
    (await fetch(origin + "/api/workspace")).status !== 403
  )
    throw Error("Session isolation failed");
  async function waitFor(check, message) {
    const until = Date.now() + 20000;
    do {
      if (await check()) return;
      await new Promise((resolve) => setTimeout(resolve, 100));
    } while (Date.now() < until);
    throw Error(message);
  }
  const visible = (selector) => () =>
    web.executeJavaScript(
      "!!document.querySelector(" + JSON.stringify(selector) + ")",
    );
  if (!recovering) {
    await checkHostedSession();
    await waitFor(
      visible('.tool-choice button[data-choice="writing"]'),
      "Missing first launch writing choice",
    );
    await web.executeJavaScript(
      `document.querySelector('.tool-choice button[data-choice="writing"]').click()`,
    );
    await waitFor(visible("header button.project"), "Editor failed to mount");
    if (await visible('nav button[aria-label="Game"]')())
      throw Error("Game tools visible in writing only");
    await web.executeJavaScript(`(async()=>{
      if(typeof window.require!=="undefined"||typeof window.process!=="undefined")throw Error("Renderer is privileged");
      const data=await fetch("/api/workspace").then(r=>r.json());
      const native=window.orchard;
      const options=await native.settings();
      const projects=await fetch("/api/projects").then(r=>r.json());
      await native.visit("main",projects);
      if((await native.startup("projects")).startup!=="projects")throw Error("Startup preference failed");
      if(options.keep!==14)throw Error("Missing desktop settings");
      if(!options.lock&&!(await native.protect()).lock)throw Error("Startup lock failed");
      const files=await fetch("/api/copies",{method:"POST",headers:{"X-Writer":"1","Content-Type":"application/json"},body:JSON.stringify({rev:data.rev})}).then(r=>r.json());
      if(!files.some(s=>s.includes("manual-")))throw Error("Backup failed");
    })()`);
    if ((await createProfile(home, node, root).open(challenge)) !== password)
      throw Error("Unlock failed");
    web.send("orchard-command", "settings");
    await waitFor(
      () =>
        web.executeJavaScript(
          `document.querySelector(".release-info")?.textContent.includes(${JSON.stringify(app.getVersion())})`,
        ),
      "Desktop version label mismatch",
    );
    await waitFor(
      () =>
        web.executeJavaScript(
          `[...document.querySelectorAll(".settings-page summary")].some(x=>x.textContent==="Two-step sign-in")`,
        ),
      "Missing desktop authenticator controls",
    );
    // Settings leaves out the title of a project nobody has written in yet.
    await web.executeJavaScript(
      `document.querySelector('nav button[aria-label="Manuscript"]').click()`,
    );
    await waitFor(visible("header button.project"), "Missing project button");
    await web.executeJavaScript(
      'document.querySelector("header button.project").click()',
    );
    await waitFor(
      visible("dialog[open] input[autofocus],dialog[open] label input"),
      "Missing project title",
    );
    await web.executeJavaScript(`(()=>{
      const input=[...document.querySelectorAll("dialog[open] label")].find(x=>x.textContent.trim()==="Title")?.querySelector("input");
      if(!input)throw Error("Missing project title field");
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(input,"Recover this manuscript");
      input.dispatchEvent(new Event("input",{bubbles:true}));
    })()`);
    await waitFor(
      () => vault.journal("main")?.project.title === "Recover this manuscript",
      "Editor did not journal the change",
    );
    const pid = web.getOSProcessId();
    if (!Number.isInteger(pid) || pid <= 1 || pid === process.pid)
      throw Error("Invalid smoke renderer process");
    console.log(
      "Desktop smoke verified the draft on disk. Interrupting the renderer.",
    );
    interruptTimer = setTimeout(
      () =>
        fail(Error("Renderer did not terminate after the interrupted edit")),
      15000,
    );
    // Avoid waiting for Chromium crash reporting on headless Linux runners.
    if (process.platform === "linux") process.kill(pid, "SIGKILL");
    else web.forcefullyCrashRenderer();
    return;
  }
  await waitFor(
    () =>
      web.executeJavaScript(`(()=>{
    const button=[...document.querySelectorAll("button")].find(b=>b.textContent==="Recover draft");
    if(!button)return false;
    button.click();
    return true;
  })()`),
    "Missing recovery prompt",
  );
  await waitFor(
    () =>
      web.executeJavaScript(
        `document.querySelector("header button.project span")?.textContent==="Recover this manuscript"`,
      ),
    "Recovery did not return to the edited project",
  );
  if (vault.pendingBook()) throw Error("Recovered journal was not cleared");
  if (await visible('nav button[aria-label="Game"]')())
    throw Error("Writing preference did not persist across restart");
  web.send("orchard-command", "backups");
  await waitFor(
    visible('[data-setting="desktop-backups"]'),
    "Workspace menu failed",
  );
  const downloaded = new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(Error("Timed out saving the project")),
      15000,
    );
    ses.once("will-download", (_, item) =>
      item.once("done", (_, state) => {
        clearTimeout(timer);
        if (state === "completed") resolve();
        else reject(Error(state));
      }),
    );
  });
  web.send("orchard-command", "copy");
  await downloaded;
  const exported = JSON.parse(
    require("node:fs").readFileSync(join(home, "test-download"), "utf8"),
  );
  if (exported.title !== "Recover this manuscript")
    throw Error("Export after recovery failed");
  console.log("Desktop smoke passed");
  await finish(0);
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
