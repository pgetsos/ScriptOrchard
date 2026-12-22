import { createHash } from "node:crypto";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:net";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve, isAbsolute } from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as wait } from "node:timers/promises";
import { parseArgs } from "node:util";
import { version } from "node:process";
import { dailyLimit } from "./allowance.mjs";

const root =
  process.env.ORCHARD_HOME || fileURLToPath(new URL("../../", import.meta.url));
const appVersion = JSON.parse(
  readFileSync(new URL("../package.json", import.meta.url)),
).version;
const help = `Script Orchard Desktop Bridge ${appVersion} · Node ${version}

Start your Script Orchard server first. Defaults to local Docker on port 3017.
  --app-url <origin>     Trusted HTTPS workspace, or loopback HTTP
  --allow-insecure-http  Allow unencrypted remote HTTP on a trusted network
  --token-file <path>    File containing the optional server access token
  --port 3000            Local Node server, or server port on the SSH host
  --ssh user@host        Connect using a trusted SSH alias and key
  --bridge-port 3019     Browser port on this computer
  --ollama-port 11434    Optional local Ollama port
  --godot <folder>       Folder containing project.godot
  --no-open              Keep the browser closed
  --check                Check the server connection and exit
  --console              Run the bridge without the system tray
  --check-updates        Check the latest stable GitHub release
  --version              Show the installed version
  --help                 Show these options

To save settings, copy bridge.example.json to bridge.json beside the launcher.
Start without arguments for the system tray. Use --console for headless use.`;
const args = parseArgs({
  options: {
    "allow-insecure-http": { type: "boolean" },
    "app-url": { type: "string" },
    "token-file": { type: "string" },
    port: { type: "string" },
    ssh: { type: "string" },
    "bridge-port": { type: "string" },
    "ollama-port": { type: "string" },
    godot: { type: "string" },
    "no-open": { type: "boolean" },
    check: { type: "boolean" },
    version: { type: "boolean" },
    help: { type: "boolean", short: "h" },
  },
}).values;
if (args.help || args.version) {
  console.log(args.help ? help : help.split("\n")[0]);
  process.exit(0);
}
let tunnel;
function stop() {
  if (tunnel?.exitCode === null && !tunnel.killed) tunnel.kill();
}
process.on("exit", stop);
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"])
  process.once(signal, () => process.exit(0));
function port(value) {
  if (
    !/^\d{1,5}$/.test(String(value)) ||
    Number(value) < 1 ||
    Number(value) > 65535
  )
    throw Error("Choose port numbers between 1 and 65535.");
  return Number(value);
}
async function isFree(port) {
  const probe = createServer();
  probe.listen(port, "127.0.0.1");
  try {
    await once(probe, "listening");
  } catch (error) {
    if (error.code === "EADDRINUSE") return false;
    throw error;
  }
  await new Promise((resolve) => probe.close(resolve));
  return true;
}
/** Says who has the port before anything else starts. */
async function claimPort(port) {
  if (await isFree(port)) return;
  const url = "http://127.0.0.1:" + port + "/";
  const other = await fetch(url + "health", {
    redirect: "error",
    signal: AbortSignal.timeout(2000),
  })
    .then((r) => r.headers.get("x-orchard-bridge"))
    .catch(() => null);
  throw Error(
    other
      ? "Desktop Bridge is already running at " +
          url +
          ". Quit it first, or set another bridgePort."
      : "Port " +
          port +
          " is already in use by another program. Set another bridgePort in bridge.json.",
  );
}
async function start() {
  const config = join(root, "bridge.json");
  const settings = existsSync(config)
    ? JSON.parse(readFileSync(config, "utf8"))
    : {};
  const fields = [
    "githubCli",
    "appUrl",
    "allowInsecureHttp",
    "tokenFile",
    "claudePath",
    "codexPath",
    "ssh",
    "autoPairSubscriptions",
    "port",
    "bridgePort",
    "ollamaPort",
    "openBrowser",
    "godot",
    "dailyPrompts",
  ];
  if (
    !settings ||
    typeof settings !== "object" ||
    Array.isArray(settings) ||
    Object.keys(settings).some((k) => !fields.includes(k))
  )
    throw Error(
      "Unrecognized settings. Compare bridge.json with bridge.example.json.",
    );
  const server = port(args.port ?? settings.port ?? 3017),
    local = port(args["bridge-port"] ?? settings.bridgePort ?? 3019);
  const ssh = args.ssh ?? settings.ssh ?? "";
  process.env.BRIDGE_DAILY_PROMPTS = String(dailyLimit(settings.dailyPrompts));
  if (!args.check) await claimPort(local);
  delete process.env.SCRIPT_ORCHARD_AUTO_PAIR;
  if (settings.autoPairSubscriptions === true && !args.check) {
    if (!settings.ssh || settings.ssh !== ssh || args.port)
      throw Error("Automatic pairing needs the saved SSH host and port.");
    process.env.SCRIPT_ORCHARD_AUTO_PAIR = "1";
  }
  if (
    typeof ssh !== "string" ||
    (ssh && !/^[a-zA-Z0-9_][a-zA-Z0-9_.@-]*$/.test(ssh))
  )
    throw Error("Choose an SSH host alias or user@host.");
  const address = args["app-url"] ?? settings.appUrl ?? "";
  if (typeof address !== "string" || (address && (ssh || args.port)))
    throw Error("Choose appUrl or SSH and port, not both.");
  let origin,
    insecure = false;
  if (address) {
    const { workspaceOrigin } = await import("./origin.mjs");
    const u = workspaceOrigin(
      address,
      args["allow-insecure-http"] === true ||
        (!args["app-url"] && settings.allowInsecureHttp === true),
    );
    insecure =
      u.protocol === "http:" &&
      !["localhost", "127.0.0.1", "[::1]"].includes(u.hostname);
    if (insecure)
      console.warn(
        "Unencrypted HTTP: passwords and writing travel in plain text.",
      );
    origin = u.origin;
    if (
      ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname) &&
      Number(u.port || (u.protocol === "https:" ? 443 : 80)) === local
    )
      throw Error("The workspace cannot point at the bridge itself.");
  }
  const tokenPath = args["token-file"] ?? settings.tokenFile;
  let token = "";
  if (tokenPath) {
    try {
      token = readFileSync(resolve(root, tokenPath), "utf8").trim();
    } catch {
      throw Error("Cannot read tokenFile. Check its location and permissions.");
    }
    if (!/^[A-Za-z0-9._~-]{32,256}$/.test(token))
      throw Error("Expected a 32–256 character server access token.");
  }
  for (const [field, key] of [
    ["claudePath", "WRITER_CLAUDE"],
    ["codexPath", "WRITER_CODEX"],
  ]) {
    const file = settings[field];
    if (!file) continue;
    if (typeof file !== "string" || !isAbsolute(file) || !existsSync(file))
      throw Error("Set " + field + " to an existing absolute executable path.");
    process.env[key] = file;
  }
  const godot = args.godot ?? settings.godot;
  if (
    godot &&
    (!isAbsolute(godot) || !existsSync(join(godot, "project.godot")))
  )
    throw Error("Set godot to the absolute path of a Godot project folder.");
  if (godot) process.env.SCRIPT_ORCHARD_GODOT_DIR = resolve(godot);
  const upstream = ssh ? 3018 : server;
  if (!origin && local === upstream)
    throw Error("Use different bridge and server ports.");
  const windows = process.platform === "win32";
  const dataRoot = windows
    ? process.env.LOCALAPPDATA || join(homedir(), "AppData", "Local")
    : process.env.XDG_STATE_HOME || join(homedir(), ".local", "state");
  const home = join(
    dataRoot,
    "ScriptOrchard",
    "Bridge",
    origin
      ? "url-" + createHash("sha256").update(origin).digest("hex").slice(0, 24)
      : (ssh || "local") + "-" + server,
  );
  process.umask(0o077);
  mkdirSync(join(home, "private"), { recursive: true, mode: 0o700 });
  process.chdir(home);
  process.env.DATA_DIR = "private";
  process.env.BRIDGE_PORT = String(local);
  process.env.WRITER_PORT = String(upstream);
  const base = origin || "http://127.0.0.1:" + upstream;
  process.env.WRITER_APP_URL = base;
  process.env.WRITER_APP_TOKEN = token;
  process.env.WRITER_APP_ID = createHash("sha256")
    .update(ssh ? ssh + ":" + server : base)
    .digest("hex")
    .slice(0, 20);
  process.env.OLLAMA_URL =
    "http://127.0.0.1:" +
    port(args["ollama-port"] ?? settings.ollamaPort ?? 11434);
  delete process.env.SCRIPT_ORCHARD_SSH_HOST;
  if (ssh) {
    if (!(await isFree(upstream)))
      throw Error(
        "The SSH forwarding port 3018 is already in use. Close the other tunnel first.",
      );
    process.env.SCRIPT_ORCHARD_SSH_HOST = ssh;
    tunnel = spawn(
      "ssh",
      [
        "-N",
        "-T",
        "-o",
        "StrictHostKeyChecking=yes",
        "-o",
        "BatchMode=yes",
        "-o",
        "ForwardAgent=no",
        "-o",
        "ExitOnForwardFailure=yes",
        "-o",
        "ServerAliveInterval=30",
        "-o",
        "ServerAliveCountMax=3",
        "-L",
        "127.0.0.1:3018:127.0.0.1:" + server,
        ssh,
      ],
      { windowsHide: true, stdio: ["ignore", "ignore", "inherit"] },
    );
    tunnel.once("error", () => {
      console.error("Could not run OpenSSH. Check that ssh is installed.");
      process.exit(1);
    });
    tunnel.once("exit", () => {
      console.error(
        "SSH disconnected. Check the trusted host, key and local port 3018, then restart the bridge.",
      );
      process.exit(1);
    });
    await wait(550);
  }
  let ok = false;
  let remote = "";
  const gateHeaders = token ? { Authorization: "Bearer " + token } : {};
  async function checkServer() {
    const r = await fetch(base + "/health", {
      redirect: "error",
      signal: AbortSignal.timeout(3500),
    });
    if (
      !r.ok ||
      !r.headers.has("x-writer-revision") ||
      (await r.text()) !== "OK"
    )
      return false;
    const versionHeader = r.headers.get("x-writer-version");
    remote = /^\d{1,8}\.\d{1,8}\.\d{1,8}$/.test(versionHeader || "")
      ? versionHeader
      : "";
    process.env.WRITER_SERVER_VERSION = remote;
    return true;
  }
  for (let attempt = 0; attempt < (ssh ? 24 : 1); attempt++) {
    try {
      ok = await checkServer();
      if (ok) break;
    } catch {}
    if (ssh) await wait(450);
  }
  if (!ok)
    throw Error(
      "No Script Orchard server at " +
        (ssh ? ssh + ":" + server : base) +
        ". Check the address, SSH tunnel or reverse proxy. Interactive sign-in redirects cannot be followed.",
    );
  const gate = await fetch(base + "/api/bridge-check", {
    redirect: "error",
    signal: AbortSignal.timeout(6000),
    headers: gateHeaders,
  });
  if (!gate.ok || (await gate.text()) !== "OK")
    throw Error(
      "Bridge check failed. Verify the server version and access token.",
    );
  console.log(
    "Script Orchard Desktop Bridge " +
      appVersion +
      " connected to " +
      (ssh ? ssh + ":" + server : base) +
      ". Local data folder: " +
      join(home, "private"),
  );
  const { providers } = await import("../providers.mjs");
  const report = (login) =>
    console.log(
      "ChatGPT (Codex): " +
        login.codexStatus +
        " | Claude Code: " +
        login.claudeStatus,
    );
  if (!remote)
    console.log(
      "This server tells its version only to its owner. Sign in and open Settings to compare it.",
    );
  else if (remote !== appVersion)
    console.warn(
      "Server " + remote + " differs from bridge " + appVersion + ".",
    );
  if (args.check) {
    report(await providers(false));
    return;
  }
  const { listener, canRestart, allowance } = await import("../bridge.mjs");
  if (!listener.listening) await once(listener, "listening");
  const url = "http://127.0.0.1:" + local + "/";
  console.log("Open " + url + " in your browser. Press Ctrl+C to stop.");
  if (process.send) {
    // Status is delivered only over the parent process IPC channel.
    const send = (info, online = true) =>
      process.send?.({
        type: "status",
        url,
        remote,
        online,
        insecure,
        codex: info.codexStatus,
        claude: info.claudeStatus,
        allowance: allowance.info(),
        open: settings.openBrowser !== false,
      });
    // Checking the CLIs can take minutes on a busy computer. Open first.
    send({ codexStatus: "checking…", claudeStatus: "checking…" });
    let checking = false;
    const refresh = async () => {
      if (checking) return;
      checking = true;
      try {
        const [info, online] = await Promise.all([
          providers(false),
          checkServer()
            .then(
              async (ok) =>
                ok &&
                (
                  await fetch(base + "/api/bridge-check", {
                    redirect: "error",
                    headers: gateHeaders,
                    signal: AbortSignal.timeout(4000),
                  })
                ).ok,
            )
            .catch(() => false),
        ]);
        send(info, online);
      } finally {
        checking = false;
      }
    };
    void refresh();
    setInterval(refresh, 60000).unref();
    process.on("message", (m) => {
      if (m === "refresh") void refresh();
      if (m === "pause") allowance.pause(!allowance.info().paused);
      if (m === "stop") {
        if (!canRestart()) {
          process.send?.({ type: "busy" });
          return;
        }
        listener.close();
        process.exit(0);
      }
    });
    process.once("disconnect", () => process.exit(0));
  } else void providers(false).then(report);
  if (!args["no-open"] && settings.openBrowser !== false) {
    const browser = spawn(
      windows
        ? "rundll32.exe"
        : process.platform === "darwin"
          ? "open"
          : "xdg-open",
      windows ? ["url.dll,FileProtocolHandler", url] : [url],
      { windowsHide: true, stdio: "ignore" },
    );
    browser.on("error", () => console.log("Open the address above manually."));
    browser.unref();
  }
}
try {
  await start();
  if (args.check) process.stdout.write("", () => process.exit(0));
} catch (e) {
  console.error(
    e.code === "EADDRINUSE"
      ? "The bridge port is already in use. Close the other bridge or set bridgePort."
      : e instanceof SyntaxError
        ? "Invalid bridge.json. Compare with bridge.example.json."
        : e.message,
  );
  process.stderr.write("", () => process.exit(1));
}
