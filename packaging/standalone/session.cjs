const { fork } = require("node:child_process");
const { randomBytes } = require("node:crypto");
const {
  mkdirSync,
  existsSync,
  readFileSync,
  writeFileSync,
} = require("node:fs");
const { join } = require("node:path");

const secret = () => randomBytes(32).toString("hex");

// Keep the workspace password out of the web renderer and the integration process.
async function start({ root, node, home, onFailure }) {
  mkdirSync(home, { recursive: true, mode: 0o700 });
  const credentials = join(home, "owner-password.txt");
  const portFile = join(home, "editor-port");
  const first = !existsSync(credentials);
  if (first) {
    if (existsSync(join(home, "workspace/writer.sqlite")))
      throw Error(
        "Restore owner-password.txt from your backup before starting.",
      );
    writeFileSync(credentials, secret(), { mode: 0o600, flag: "wx" });
  }
  const password = readFileSync(credentials, "utf8").trim();
  const port = existsSync(portFile)
    ? Number(readFileSync(portFile, "utf8"))
    : 0;
  if (!Number.isInteger(port) || port < 0 || port > 65535)
    throw Error("Invalid saved editor port.");
  const serverToken = secret(),
    windowToken = secret();
  const children = [];
  let stopping = false;
  async function stop() {
    stopping = true;
    let clean = true;
    for (const child of children.slice().reverse()) {
      if (child.exitCode !== null || child.signalCode !== null) continue;
      await new Promise((resolve) => {
        const timer = setTimeout(() => child.kill("SIGKILL"), 12000);
        child.once("exit", (code) => {
          clearTimeout(timer);
          if (code !== 0) clean = false;
          resolve();
        });
        if (child.connected) child.disconnect();
        else child.kill();
      });
    }
    return clean;
  }
  function launch(role, settings) {
    const env = {};
    for (const [k, v] of Object.entries(process.env)) {
      if (
        /^(path|home|user|userprofile|localappdata|appdata|temp|tmp|tmpdir|systemroot|windir|comspec|pathext|lang|xdg_.*|ollama_url|script_orchard_godot_dir|writer_codex|writer_claude)$/i.test(
          k,
        )
      )
        env[k] = v;
    }
    return new Promise((resolve, reject) => {
      const child = fork(
        join(root, "packaging/standalone/service.mjs"),
        [role],
        {
          execPath: node,
          execArgv: [],
          cwd: root,
          windowsHide: true,
          env: { ...env, ...settings, DATA_DIR: join(home, role) },
          stdio: ["ignore", "ignore", "inherit", "ipc"],
        },
      );
      children.push(child);
      const timer = setTimeout(
        () => reject(Error(role + " startup timed out.")),
        90000,
      );
      const failed = () => {
        clearTimeout(timer);
        const error = Error(
          "The local " +
            role +
            " stopped. Check storage and whether the saved port is in use.",
        );
        reject(error);
        if (!stopping) onFailure(error);
      };
      child.once("error", failed);
      child.once("exit", failed);
      child.once("message", ({ port }) => {
        clearTimeout(timer);
        resolve("http://127.0.0.1:" + port);
      });
    });
  }
  try {
    const server = await launch("workspace", {
      HOST: "127.0.0.1",
      PORT: "0",
      WRITER_PASSWORD: password,
      WRITER_BRIDGE_TOKEN: serverToken,
    });
    const origin = await launch("integrations", {
      BRIDGE_PORT: String(port),
      WRITER_APP_URL: server,
      WRITER_APP_TOKEN: serverToken,
      ORCHARD_WINDOW_TOKEN: windowToken,
      WRITER_SERVER_VERSION: require(join(root, "package.json")).version,
    });
    if (!port) writeFileSync(portFile, new URL(origin).port, { mode: 0o600 });
    const headers = { "X-Orchard-Window": windowToken };
    let cookie;
    if (first) {
      const response = await fetch(origin + "/api/login", {
        method: "POST",
        headers: {
          ...headers,
          "Content-Type": "application/json",
          "X-Writer": "1",
        },
        body: JSON.stringify({ password }),
        redirect: "error",
        signal: AbortSignal.timeout(15000),
      });
      cookie = response.headers
        .get("set-cookie")
        ?.match(/^nw_session=([0-9a-f]{64});/)?.[1];
      if (!response.ok || !cookie)
        throw Error("Initial workspace login failed.");
    }
    return { origin, headers, cookie, stop, credentials };
  } catch (error) {
    await stop();
    throw error;
  }
}
module.exports = { start };
