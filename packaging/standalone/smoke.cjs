// Checks the packaged program by using it, started with --desktop-smoke and
// then --desktop-smoke-recover. A normal start never loads this file. It works
// in its own temporary profile and cannot open a real workspace.
const { join } = require("node:path");
const { tmpdir } = require("node:os");
const { existsSync, mkdirSync, readFileSync } = require("node:fs");

module.exports = (app) => {
  const recovering = process.argv.includes("--desktop-smoke-recover");
  const id = process.env.ORCHARD_SMOKE_ID;
  if (!/^[a-f0-9-]{36}$/.test(id))
    throw Error("Set ORCHARD_SMOKE_ID to a new UUID for each smoke test.");
  const dir = join(tmpdir(), "orchard-smoke-" + id);
  if (!recovering) mkdirSync(dir, { mode: 0o700 });
  else if (!existsSync(join(dir, "local/owner.key")))
    throw Error("Missing first-launch smoke profile");
  app.setPath("userData", dir);

  let interruptTimer;
  async function waitFor(check, message) {
    const until = Date.now() + 20000;
    do {
      if (await check()) return;
      await new Promise((resolve) => setTimeout(resolve, 100));
    } while (Date.now() < until);
    throw Error(message);
  }
  /** Types the same passphrase into every prompt. */
  const answer = (web) =>
    web.executeJavaScript(`
      for(const input of document.querySelectorAll("input"))input.value="Temporary smoke passphrase";
      document.querySelector("form").requestSubmit();
    `);
  /** Hold off autosave while the test interrupts a real edit. */
  const holds = (details) =>
    !recovering &&
    details.method === "PUT" &&
    new URL(details.url).pathname === "/api/project";
  function interrupted(details) {
    if (!interruptTimer || details.reason === "clean-exit") return false;
    clearTimeout(interruptTimer);
    console.log("Desktop smoke observed renderer termination", details.reason);
    return true;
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
  /** Uses the open editor. The first run ends by interrupting an edit. */
  async function run({ web, origin, home, vault, unlockAgain, fail, finish }) {
    const owner = await web.executeJavaScript(
      `fetch("/api/workspace").then(r=>r.json()).then(w=>w?.user?.role)`,
    );
    if (
      owner !== "owner" ||
      (await fetch(origin + "/api/workspace")).status !== 403
    )
      throw Error("Session isolation failed");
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
      if(await native.godot()!==null)throw Error("Unexpected Godot folder");
      if(await native.startup("elsewhere").then(()=>true,()=>false))throw Error("Invalid request accepted");
      if(!options.lock&&!(await native.protect()).lock)throw Error("Startup lock failed");
      const files=await fetch("/api/copies",{method:"POST",headers:{"X-Writer":"1","Content-Type":"application/json"},body:JSON.stringify({rev:data.rev})}).then(r=>r.json());
      if(!files.some(s=>s.includes("manual-")))throw Error("Backup failed");
      // The server starts another program from the installed files for these.
      const read=await fetch("/api/preview?type=md",{method:"POST",headers:{"X-Writer":"1","Content-Type":"application/octet-stream"},body:"# One\\n\\nImported words"});
      if(!read.ok||!(await read.text()).includes("Imported words"))throw Error("Import failed");
      const word=await fetch("/api/word");
      if(!word.ok||(await word.blob()).size<1000)throw Error("Word export failed");
    })()`);
      console.log("Desktop smoke imported and exported a file");
      if (!(await unlockAgain())) throw Error("Unlock failed");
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
        () =>
          vault.journal("main")?.project.title === "Recover this manuscript",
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
      web.session.once("will-download", (_, item) =>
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
      readFileSync(join(home, "test-download"), "utf8"),
    );
    if (exported.title !== "Recover this manuscript")
      throw Error("Export after recovery failed");
    console.log("Desktop smoke passed");
    await finish(0);
  }
  return { recovering, answer, holds, interrupted, run };
};
