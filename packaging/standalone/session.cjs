const { fork, execFileSync } = require("node:child_process");
const { randomBytes } = require("node:crypto");
const { join } = require("node:path");
const fs = require("node:fs");
const { write } = require("./profile.cjs");

const checkWorkspaceKey = (node, root) => (db, password) =>
  execFileSync(node, [join(root, "packaging/standalone/verify.mjs"), db], {
    input: password,
    encoding: "utf8",
    windowsHide: true,
    timeout: 15000,
    env: { SystemRoot: process.env.SystemRoot },
  });

async function start({
  root,
  node,
  home,
  password,
  settings,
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
  const env = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (
      /^(path|home|user|userprofile|localappdata|appdata|temp|tmp|tmpdir|systemroot|windir|comspec|pathext|lang|xdg_.*|ollama_url|script_orchard_godot_dir|writer_codex|writer_claude|codex_home|claude_config_dir)$/i.test(
        k,
      )
    )
      env[k] = v;
  }
  const child = fork(join(root, "server/main.ts"), [], {
    execPath: node,
    execArgv: [],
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
  try {
    const info = await new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => reject(Error("Workspace startup timed out.")),
        90000,
      );
      function failed() {
        clearTimeout(timer);
        reject(
          Error(
            "The local workspace could not start. Check storage and permissions.",
          ),
        );
      }
      child.once("error", failed);
      child.once("exit", failed);
      child.once("message", (m) => {
        clearTimeout(timer);
        resolve(m);
      });
    });
    const origin = "http://127.0.0.1:" + info.port;
    if (info.port !== port) write(portFile, info.port);
    const headers = { "X-Orchard-Window": token };
    const code = info.factor ? await prompt("code") : "";
    if (code === null) {
      await stop();
      return null;
    }
    const response = await fetch(origin + "/api/login", {
      method: "POST",
      headers: {
        ...headers,
        "Content-Type": "application/json",
        "X-Writer": "1",
      },
      body: JSON.stringify({ password, code }),
      redirect: "error",
      signal: AbortSignal.timeout(15000),
    });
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
      books: new Set(info.books),
      untouched: info.untouched === true,
    };
  } catch (error) {
    await stop();
    throw error;
  }
}
module.exports = { start, checkWorkspaceKey };
