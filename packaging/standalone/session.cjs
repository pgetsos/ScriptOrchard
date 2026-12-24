const { spawn, spawnSync, execFile } = require("node:child_process");
const { randomBytes } = require("node:crypto");
const { join } = require("node:path");
const fs = require("node:fs");
const { write } = require("./profile.cjs");

/** Node.js for Linux needs one library that small systems leave out. */
function checkRuntime(node) {
  if (process.platform !== "linux") return;
  const { status, stderr } = spawnSync(node, ["--version"], {
    encoding: "utf8",
  });
  if (status && stderr.includes("libatomic"))
    throw Error(
      "Script Orchard needs the system library libatomic. Install the package libatomic1 on Debian, Ubuntu and openSUSE, or libatomic on Fedora. Then open Script Orchard again.",
    );
}

/** Reads the whole database, so there is no time limit. */
const checkWorkspaceKey = (node, root) => (db, password) =>
  new Promise((resolve, reject) => {
    const child = execFile(
      node,
      [join(root, "packaging/standalone/verify.mjs"), db],
      { windowsHide: true, env: { SystemRoot: process.env.SystemRoot } },
      (error, answer) => (error ? reject(error) : resolve(answer)),
    );
    child.stdin.on("error", () => {});
    child.stdin.end(password);
  });

/**
 * Starts the private workspace server and signs in. Waits as long as the server
 * runs, because converting a large workspace after an update can take minutes.
 * Returns null if the person cancels through `signal` or a prompt.
 */
async function start({
  root,
  node,
  home,
  password,
  settings,
  godot,
  signal,
  prompt,
  onFailure,
}) {
  const portFile = join(home, "editor-port");
  const saved = fs.existsSync(portFile)
    ? Number(fs.readFileSync(portFile, "utf8"))
    : 0;
  const port =
    Number.isInteger(saved) && saved > 1023 && saved <= 65535 ? saved : 0;
  const token = randomBytes(32).toString("hex");
  // The last six open the provider's sign-in page in the browser on Linux.
  const env = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (
      /^(path|home|user|userprofile|localappdata|appdata|temp|tmp|tmpdir|systemroot|windir|comspec|pathext|lang|xdg_.*|ollama_url|script_orchard_godot_dir|writer_codex|writer_claude|codex_home|claude_config_dir|display|wayland_display|xauthority|dbus_session_bus_address|desktop_session|browser)$/i.test(
        k,
      )
    )
      env[k] = v;
  }
  // A folder set in the environment comes before the one chosen in the editor.
  const ownGodot = Object.keys(env).some((k) =>
    /^script_orchard_godot_dir$/i.test(k),
  );
  if (godot && !ownGodot) env.SCRIPT_ORCHARD_GODOT_DIR = godot;
  const child = spawn(node, [join(root, "server/main.ts")], {
    cwd: root,
    windowsHide: true,
    env: {
      ...env,
      HOST: "127.0.0.1",
      PORT: String(port),
      DATA_DIR: join(home, "workspace"),
      WRITER_PASSWORD: password,
      ORCHARD_WINDOW_TOKEN: token,
      BACKUP_DIR: settings.folder,
      BACKUP_KEEP: String(settings.keep),
      BACKUP_SCHEDULE: settings.schedule,
    },
    stdio: ["ignore", "ignore", "inherit", "ipc"],
  });
  let stopped,
    ready = false;
  const exited = new Promise((resolve) => {
    child.once("error", () => resolve(false));
    child.once("exit", (code) => {
      resolve(code === 0);
      if (ready && !stopped)
        onFailure(
          Error(
            "The workspace stopped. Reopen Script Orchard to recover your draft.",
          ),
        );
    });
  });
  function stop() {
    if (!stopped) {
      const timer = setTimeout(() => child.kill("SIGKILL"), 12000);
      stopped = exited.finally(() => clearTimeout(timer));
      if (child.connected) child.disconnect();
    }
    return stopped;
  }
  const cancelled = Symbol("cancelled");
  const gone = new Promise((resolve) => {
    if (signal?.aborted) resolve(cancelled);
    signal?.addEventListener("abort", () => resolve(cancelled), { once: true });
  });
  try {
    const unusable = () => {
      throw Error(
        "The local workspace could not start. Check storage and permissions.",
      );
    };
    const failed = exited.then(unusable);
    // Whoever waits for it handles it. After that it is the normal exit.
    failed.catch(() => {});
    const orEnd = (work) => Promise.race([work, failed, gone]);
    const info = await orEnd(
      new Promise((resolve) => child.once("message", resolve)),
    );
    if (info === cancelled) {
      await stop();
      return null;
    }
    const origin = "http://127.0.0.1:" + info.port;
    if (info.port !== port) write(portFile, info.port);
    const headers = { "X-Orchard-Window": token };
    const code = info.factor ? await prompt("code") : "";
    if (code === null) {
      await stop();
      return null;
    }
    const request = new AbortController();
    const signIn = fetch(origin + "/api/login", {
      method: "POST",
      headers: {
        ...headers,
        "Content-Type": "application/json",
        "X-Writer": "1",
      },
      body: JSON.stringify({ password, code }),
      redirect: "error",
      signal: request.signal,
    }).catch(unusable);
    signIn.catch(() => {});
    const response = await orEnd(signIn).finally(() => request.abort());
    if (response === cancelled) {
      await stop();
      return null;
    }
    const cookie = response.headers
      .get("set-cookie")
      ?.match(/^nw_session=([0-9a-f]{64});/)?.[1];
    if (!response.ok || !cookie)
      throw Error(
        info.factor
          ? "Check the authenticator or recovery code and reopen Script Orchard."
          : "Could not open the local workspace.",
      );
    ready = true;
    return {
      origin,
      headers,
      cookie,
      stop,
      /** Uses another Godot project from now on. */
      async godot(folder) {
        if (ownGodot || !child.connected) return;
        // Wait for its answer, so that the editor's next question sees it.
        const known = new Promise((resolve) => child.once("message", resolve));
        child.send({ godot: folder || "" });
        await Promise.race([known, exited]);
      },
      books: new Set(info.books),
      untouched: info.untouched === true,
    };
  } catch (error) {
    await stop();
    throw error;
  }
}
module.exports = { start, checkWorkspaceKey, checkRuntime };
