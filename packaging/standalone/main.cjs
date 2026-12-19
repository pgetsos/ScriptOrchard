const {
  app,
  BrowserWindow,
  dialog,
  Menu,
  session,
  shell,
} = require("electron");
const { join } = require("node:path");
const { mkdtempSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { start } = require("./session.cjs");

const smoke = process.argv.includes("--desktop-smoke");
if (smoke)
  app.setPath("userData", mkdtempSync(join(tmpdir(), "orchard-smoke-")));
app.enableSandbox();
let services,
  editor,
  closing = false;
async function finish(code) {
  if (closing) return;
  closing = true;
  if (editor && !editor.isDestroyed()) editor.destroy();
  const clean = await services?.stop();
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
  const home = join(app.getPath("userData"), "local");
  const node = join(
    process.resourcesPath,
    "runtime",
    process.platform === "win32" ? "node.exe" : "node",
  );
  services = await start({ root, node, home, onFailure: fail });
  const { origin, headers, cookie, credentials } = services;
  const ses = session.defaultSession;
  secureSession(ses, origin, headers);
  if (cookie) {
    await ses.cookies.set({
      url: origin + "/api",
      name: "nw_session",
      value: cookie,
      path: "/api",
      httpOnly: true,
      sameSite: "strict",
      expirationDate: Math.floor(Date.now() / 1000) + 30 * 86400,
    });
    await ses.cookies.flushStore();
  }
  editor = new BrowserWindow({
    width: 1340,
    height: 890,
    minWidth: 740,
    minHeight: 540,
    title: "Script Orchard",
    icon: join(root, "server/icon-512.png"),
    backgroundColor: "#faf9f5",
    show: false,
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webviewTag: false,
    },
  });
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      {
        label: "Workspace",
        submenu: [
          { label: "Show local files", click: () => shell.openPath(home) },
          {
            label: "Locate owner password",
            click: () => shell.showItemInFolder(credentials),
          },
          { type: "separator" },
          { role: "quit" },
        ],
      },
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
  web.setWindowOpenHandler(() => ({ action: "deny" }));
  web.on("will-navigate", (event, url) => {
    if (new URL(url).origin !== origin) event.preventDefault();
  });
  web.on("will-prevent-unload", (event) => {
    if (
      dialog.showMessageBoxSync(editor, {
        type: "warning",
        message: "Some edits have not been saved.",
        buttons: ["Keep writing", "Discard and close"],
        defaultId: 0,
        cancelId: 0,
      }) === 1
    )
      event.preventDefault();
  });
  web.on("render-process-gone", () =>
    fail(
      Error("The editor stopped. Reopen Script Orchard to recover saved work."),
    ),
  );
  await editor.loadURL(origin);
  if (!smoke) return editor.show();
  const owner = await web.executeJavaScript(
    `fetch("/api/workspace").then(r=>r.json()).then(w=>w?.user?.role)`,
  );
  if (
    owner !== "owner" ||
    (await fetch(origin + "/api/workspace")).status !== 403
  )
    throw Error("Session isolation failed");
  await web.executeJavaScript(`new Promise((resolve,reject)=>{
    const timer=setInterval(()=>{if(document.querySelector("#root button")){clearInterval(timer);resolve(true)}},100);
    setTimeout(()=>reject(new Error("Editor failed to mount")),20000);
  })`);
  console.log("Desktop smoke passed");
  await finish(0);
}
if (!app.requestSingleInstanceLock()) app.exit(0);
else {
  app.on("second-instance", () => {
    if (editor) {
      editor.restore();
      editor.focus();
    }
  });
  app.on("window-all-closed", () => void finish(0));
  app.on("will-quit", (event) => {
    event.preventDefault();
    void finish(0);
  });
  app.whenReady().then(launch).catch(fail);
}
