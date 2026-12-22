import { spawn, fork } from "node:child_process";
import { createInterface } from "node:readline";
import { setTimeout as wait } from "node:timers/promises";
import { basename, join } from "node:path";
import {
  mkdirSync,
  readFileSync,
  copyFileSync,
  existsSync,
  constants,
  rmSync,
  lstatSync,
} from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { describe } from "./allowance.mjs";
import {
  github,
  latest,
  verified,
  extract,
  newer,
  compatibility,
  versionAt,
  atomicJson,
  slot,
  day,
  platform,
  savedJson,
  tidy,
  trusted,
  switchWorker,
} from "./updates.mjs";

const windows = process.platform === "win32";
function read(file) {
  return JSON.parse(readFileSync(file, "utf8"));
}
function runtime(dir) {
  return join(dir, "runtime", windows ? "node.exe" : "node");
}
export async function manage(root, selection, args) {
  const config = join(root, "bridge.json"),
    updates = join(root, ".updates");
  const prefsPath = join(updates, "options.json"),
    marker = join(updates, "current.json");
  let current = slot(root, selection.active),
    installed = versionAt(current);
  const repo = read(join(root, "app/packaging/release.json")).repository;
  const source = () =>
    github(repo, existsSync(config) && read(config).githubCli === true);
  const unsigned = () => (trusted() ? "" : " · updates are not signed");
  if (args[0] === "--check-updates") {
    try {
      const release = await latest(source(), platform, trusted());
      console.log(
        "Installed " +
          installed +
          " | Latest " +
          release.version +
          " | " +
          (newer(release.version, installed)
            ? "Update available"
            : "Up to date") +
          unsigned(),
      );
    } catch (e) {
      console.error(e.message);
      process.exitCode = 1;
    }
    return;
  }
  mkdirSync(updates, { recursive: true, mode: 0o700 });
  if (lstatSync(updates).isSymbolicLink())
    throw Error("Invalid update folder.");
  const lock = new DatabaseSync(join(updates, "running.sqlite"));
  process.once("exit", () => lock.close());
  try {
    lock.exec("BEGIN EXCLUSIVE");
  } catch {
    throw Error("Bridge is already running. Check the system tray.");
  }
  const prefs = savedJson(prefsPath);
  const consoleMode = args[0] === "--console";
  const forwarded = consoleMode ? args.slice(1) : [];
  let tray,
    worker,
    info,
    release,
    checking = false,
    switching = false,
    quitting = false,
    opening = true;
  let status = "Connecting…",
    notice = "Checking for updates…",
    error = "";
  let pairing = "";
  function show() {
    const data = [
      "Script Orchard " + installed,
      pairing && info?.online ? status + " · " + pairing : status,
      info ? "ChatGPT · " + info.codex : "ChatGPT · unchecked",
      info ? "Claude · " + info.claude : "Claude · unchecked",
      info?.insecure
        ? "Unencrypted HTTP connection"
        : info
          ? compatibility(installed, info.remote)
          : "",
      notice,
      release && newer(release.version, installed) && !switching && !checking
        ? "yes"
        : "no",
      prefs.auto === true ? "yes" : "no",
      info?.url || "",
      error,
      describe(info?.allowance),
      info?.allowance?.paused ? "yes" : "no",
    ];
    const line = data
      .map((s) => s.replace(/[\t\r\n]/g, " ").slice(0, 200))
      .join("\t");
    if (consoleMode) console.log(line);
    else if (tray?.stdin.writable) tray.stdin.write(line + "\n");
  }
  function openTarget(target, settings = false) {
    if (!target) return;
    const command = windows
      ? settings
        ? "notepad.exe"
        : "rundll32.exe"
      : process.platform === "darwin"
        ? "open"
        : "xdg-open";
    const child = spawn(
      command,
      windows && !settings ? ["url.dll,FileProtocolHandler", target] : [target],
      { stdio: "ignore", windowsHide: !settings },
    );
    child.on("error", () => {
      error = "Could not open " + target;
      show();
    });
    child.unref();
  }
  async function start(dir, trial = false) {
    info = null;
    status = "Connecting…";
    error = "";
    show();
    const child = fork(
      join(dir, "app/packaging/launcher.mjs"),
      [...forwarded, "--no-open"],
      {
        execPath: runtime(dir),
        execArgv: [],
        cwd: dir,
        windowsHide: true,
        silent: true,
        env: { ...process.env, ORCHARD_HOME: root },
      },
    );
    worker = child;
    pairing = "";
    child.stdout.resume();
    let errors = "";
    child.stderr.on(
      "data",
      (chunk) => (errors = (errors + chunk).slice(-2000)),
    );
    const healthy = new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => reject(Error("Connection timed out.")),
        45000,
      );
      child.on("error", (e) => {
        clearTimeout(timer);
        reject(e);
      });
      child.on("message", (m) => {
        if (worker === child && m.type === "relay") {
          pairing = m.text;
          if (!switching) show();
          return;
        }
        if (worker === child && m.type === "allowance" && info) {
          info.allowance = m.info;
          if (!switching) show();
          return;
        }
        if (worker !== child || m.type !== "status") return;
        info = m;
        status = m.online ? "Connected · " + m.url : "Server unavailable";
        if (!switching) show();
        clearTimeout(timer);
        resolve(m);
      });
      child.once("close", () => {
        clearTimeout(timer);
        const reason = errors.trim().split(/\r?\n/).pop() || "Bridge stopped.";
        if (worker === child) {
          info = null;
          status = "Disconnected · trying again every minute";
          error = reason;
          worker = null;
          show();
        }
        reject(Error(reason));
      });
    });
    try {
      const result = await healthy;
      if (trial) {
        await wait(2500);
        if (
          worker !== child ||
          !(
            await fetch(result.url + "health", {
              redirect: "error",
              signal: AbortSignal.timeout(4000),
            })
          ).ok
        )
          throw Error("New bridge failed its health check.");
      }
      if (opening && result.open && !forwarded.includes("--no-open"))
        openTarget(result.url);
      opening = false;
    } catch (e) {
      if (worker === child) {
        worker = null;
        child.kill();
      }
      throw e;
    }
  }
  async function stop() {
    const child = worker;
    if (!child) return;
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => end(Error("Bridge did not stop.")), 10000);
      const busy = (m) => {
        if (m.type === "busy")
          end(Error("Bridge is busy. Finish active requests and retry."));
      };
      function done() {
        end();
      }
      function end(e) {
        clearTimeout(timer);
        child.off("message", busy);
        child.off("close", done);
        if (e) reject(e);
        else resolve();
      }
      child.once("close", done);
      child.on("message", busy);
      child.send("stop", (e) => {
        if (e) end(e);
      });
    });
  }
  async function install(automatic = false) {
    if (switching || checking || !release || !newer(release.version, installed))
      return;
    if (
      automatic &&
      (!info?.online ||
        info.remote !== release.version ||
        prefs.failed === release.version)
    ) {
      notice = "Available " + release.version + " · automatic install paused";
      show();
      return;
    }
    switching = true;
    const candidate = release;
    let staged;
    try {
      notice = "Downloading " + candidate.version + "…";
      show();
      await switchWorker({
        stage: async () => {
          const bytes = await verified(source(), candidate);
          notice = "Verified · preparing " + candidate.version;
          show();
          staged = await extract(root, candidate.version, bytes);
          return staged;
        },
        stop: async () => {
          if (automatic && (!info?.online || info.remote !== candidate.version))
            throw Error("Server changed during download. Try again later.");
          await stop();
        },
        start: (dir) => start(dir, true),
        commit: (dir) => {
          const next = { active: basename(dir), previous: selection.active };
          atomicJson(marker, next);
          selection = next;
          current = dir;
          installed = candidate.version;
        },
        restore: async () => {
          if (worker) await stop();
          await start(current);
        },
      });
      notice = "Updated to " + installed + " · reload the editor";
      error = "";
    } catch (e) {
      if (staged && staged !== current) {
        try {
          rmSync(staged, { recursive: true, force: true, maxRetries: 3 });
        } catch {}
      }
      // Only a failed activation warrants suppressing future automatic retries.
      if (e.message.startsWith("Update failed."))
        prefs.failed = candidate.version;
      notice = "Update not installed";
      error = e.message;
      atomicJson(prefsPath, prefs);
    } finally {
      switching = false;
      show();
    }
  }
  async function check() {
    if (checking || switching) return;
    checking = true;
    notice = "Checking for updates…";
    show();
    try {
      release = await latest(source(), platform, trusted());
      notice =
        (newer(release.version, installed)
          ? "Available " + release.version
          : "Up to date · latest " + release.version) + unsigned();
    } catch (e) {
      release = undefined;
      notice = "Update check failed · " + e.message;
    } finally {
      checking = false;
      show();
    }
    if (prefs.auto === true && release && !quitting) await install(true);
  }
  async function command(action) {
    try {
      if (action === "quit") {
        if (switching) return;
        quitting = true;
        try {
          await stop();
        } catch (e) {
          quitting = false;
          throw e;
        }
        process.exit(0);
      }
      if (action === "open" && info) openTarget(info.url);
      if (action === "settings") {
        if (!existsSync(config))
          copyFileSync(
            join(current, "bridge.example.json"),
            config,
            constants.COPYFILE_EXCL,
          );
        openTarget(config, true);
      }
      if (switching) return;
      if (action === "refresh") {
        if (worker) worker.send("refresh");
        else await command("restart");
      }
      if (action === "pause" && info) worker?.send("pause");
      if (action === "restart") {
        switching = true;
        try {
          await stop();
          await start(current);
        } finally {
          switching = false;
          show();
        }
      }
      if (action === "auto") {
        const value = { ...prefs, auto: !prefs.auto };
        atomicJson(prefsPath, value);
        Object.assign(prefs, value);
        show();
        if (value.auto) await check();
      }
      if (action === "check") await check();
      if (action === "update") await install();
    } catch (e) {
      error = e.message;
      show();
    }
  }
  function terminate(code = 0) {
    if (worker?.connected) worker.disconnect();
    tray?.kill();
    process.exit(typeof code === "number" ? code : 0);
  }
  for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"])
    process.once(sig, terminate);
  if (!consoleMode) {
    tray = spawn(
      windows ? join(current, "ScriptOrchard.exe") : "python3",
      windows ? ["--tray"] : [join(current, "app/packaging/tray.py")],
      { cwd: current, stdio: ["pipe", "pipe", "inherit"], windowsHide: true },
    );
    tray.stdin.on("error", () => {});
    tray.on("error", () => {
      console.error("Tray unavailable. Run with --console.");
      terminate(1);
    });
    tray.on("exit", (code) => {
      if (!quitting) {
        if (code) console.error("Tray unavailable. Run with --console.");
        terminate(code || 0);
      }
    });
  }
  const lines = createInterface({
    input: consoleMode ? process.stdin : tray.stdout,
  });
  lines.on("line", (action) => void command(action.trim()));
  if (consoleMode)
    console.log(
      "Commands: open, settings, refresh, restart, pause, check, update, auto, quit",
    );
  // Keep the baseline plus the two most recent successful versions.
  tidy(root, [selection.active, selection.previous]);
  // SSH drops when the computer sleeps, and at sign-in the network or SSH
  // agent may still be starting. Keep trying on every system.
  setInterval(() => {
    if (!worker && !switching && !quitting) void command("restart");
  }, 60000);
  const init = command("restart");
  setInterval(() => void check(), day);
  await init;
  await check();
}
