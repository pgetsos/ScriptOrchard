// Runs in a disposable directory on the target OS. Requires only Node built-ins.
import { traySmoke, upgradeSmoke } from "./upgrade-smoke.mjs";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import {
  existsSync,
  readFileSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { setTimeout as wait } from "node:timers/promises";
import { createHash } from "node:crypto";
const windows = process.platform === "win32";
const temp = mkdtempSync(join(tmpdir(), "Writer bridge QA "));
const testToken = crypto.randomUUID();
let failNext = false;
const server = createServer((req, res) => {
  if (req.url === "/health") {
    res.setHeader("X-Writer-Revision", "smoke");
    res.setHeader(
      "X-Writer-Version",
      JSON.parse(readFileSync("package.json", "utf8")).version,
    );
    res.end("OK");
    return;
  }
  if (req.headers.authorization !== "Bearer " + testToken)
    return res.writeHead(401).end();
  if (req.url === "/api/bridge-check") {
    if (failNext) {
      failNext = false;
      return res.writeHead(401).end();
    }
    res.end("OK");
    return;
  }
  if (req.url === "/api/workspace") {
    res.setHeader("Content-Type", "application/json");
    res.end(
      JSON.stringify({
        user: { role: "owner" },
        rev: 1,
        project: { title: "Demo", game: { lines: [{ id: "start" }] } },
      }),
    );
    return;
  }
  res.writeHead(404).end();
});
const bind = async (http) => {
  http.listen(0, "127.0.0.1");
  await once(http, "listening");
  return String(http.address().port);
};
let child;
try {
  let root;
  if (process.argv[2]) root = resolve(process.argv[2]);
  else {
    const version = JSON.parse(readFileSync("package.json", "utf8")).version;
    const name =
      "ScriptOrchard-DesktopBridge-" +
      version +
      "-" +
      (windows ? "windows-x64" : "linux-x64");
    execFileSync("tar", [
      "-xf",
      resolve("release/packages/" + name + (windows ? ".zip" : ".tar.gz")),
      "-C",
      temp,
    ]);
    root = join(temp, name);
  }
  const runtime = join(root, "runtime", windows ? "node.exe" : "node");
  const launcher = join(root, "app/packaging/launcher.mjs");
  const script = join(
    root,
    windows
      ? "ScriptOrchard-DesktopBridge.cmd"
      : "script-orchard-desktop-bridge.sh",
  );
  for (const path of [
    "LICENSE",
    "source.zip",
    "runtime/LICENSE",
    "THIRD-PARTY-NOTICES.txt",
    "app/dist/index.html",
    "app/packaging/pairing.mjs",
    "bridge.example.json",
  ])
    assert.ok(existsSync(join(root, path)), path);
  assert.ok(!existsSync(join(root, "private")));
  assert.ok(!existsSync(join(root, "bridge.json")));
  const port = await bind(server);
  const slot = createServer(),
    local = await bind(slot);
  await new Promise((resolve) => slot.close(resolve));
  const env = {
    ...process.env,
    LOCALAPPDATA: temp,
    XDG_STATE_HOME: temp,
    WRITER_CODEX: "unavailable",
    WRITER_CLAUDE: "unavailable",
  };
  const version = JSON.parse(
    readFileSync(join(root, "app/package.json"), "utf8"),
  ).version;
  const cmd = windows ? process.env.ComSpec : script;
  const params = windows
    ? ["/d", "/c", "ScriptOrchard-DesktopBridge.cmd", "--version"]
    : ["--version"];
  const result = execFileSync(cmd, params, {
    cwd: root,
    env,
    encoding: "utf8",
    windowsHide: true,
  });
  assert.ok(result.includes(version));
  writeFileSync(join(temp, "project.godot"), "config_version=5");
  const rejected = spawn(
    windows ? runtime : script,
    [
      ...(windows ? [launcher] : []),
      "--check",
      "--app-url",
      "http://writer.example.org",
    ],
    { cwd: temp, env, stdio: ["ignore", "ignore", "pipe"], windowsHide: true },
  );
  let error = "";
  rejected.stderr.on("data", (chunk) => (error += chunk));
  assert.equal((await once(rejected, "close"))[0], 1);
  assert.match(error, /HTTP is limited to loopback/);
  const tokenPath = join(temp, "test.key");
  writeFileSync(tokenPath, testToken);
  const args = [
    "--app-url",
    "http://127.0.0.1:" + port,
    "--token-file",
    tokenPath,
    "--bridge-port",
    local,
    "--no-open",
    "--godot",
    temp,
  ];
  child = spawn(
    windows ? runtime : script,
    windows ? [launcher, ...args] : args,
    { cwd: temp, env, stdio: ["ignore", "pipe", "inherit"], windowsHide: true },
  );
  const base = "http://127.0.0.1:" + local;
  const ready = await Promise.race([
    once(child.stdout, "data").then(() => true),
    once(child, "exit").then(() => false),
    wait(12000, false, { ref: false }),
  ]);
  assert.ok(ready, "Could not start bridge");
  const headers = {
    "X-Writer": "1",
    Origin: base,
    "Content-Type": "application/json",
  };
  await assert.doesNotReject(async () => {
    for (let i = 0; i < 80; i++) {
      if (
        await fetch(base + "/health")
          .then((r) => r.ok)
          .catch(() => false)
      )
        return;
      await wait(100);
    }
    throw Error("Bridge failed to listen");
  });
  assert.match(await (await fetch(base)).text(), /Script Orchard/);
  const json = async (path) =>
    (await fetch(base + "/api/" + path, { headers })).json();
  assert.equal((await json("workspace")).user.role, "owner");
  const info = await json("providers");
  assert.equal(info.codexStatus, "CLI not found");
  assert.equal(info.claudeStatus, "CLI not found");
  assert.ok(!JSON.stringify(info).includes(testToken));
  assert.equal((await json("godot-status")).configured, true);
  const sync = await fetch(base + "/api/sync-game", {
    headers,
    method: "POST",
    body: JSON.stringify({ rev: 1 }),
  });
  assert.equal(sync.status, 200);
  assert.equal(
    JSON.parse(
      readFileSync(join(temp, "script_orchard_generated/game.json"), "utf8"),
    ).project,
    "Demo",
  );
  assert.ok(
    existsSync(join(temp, "script_orchard_generated/storyboard.gd")) &&
      existsSync(
        join(temp, "script_orchard_generated/SCRIPT_ORCHARD-LICENSE.txt"),
      ),
  );
  assert.ok(
    existsSync(
      join(
        temp,
        "ScriptOrchard",
        "Bridge",
        "url-" +
          createHash("sha256")
            .update("http://127.0.0.1:" + port)
            .digest("hex")
            .slice(0, 24),
        "private",
        "assistant.sqlite",
      ),
    ),
  );
  if (!process.argv[2]) {
    const finished = once(child, "exit");
    child.kill();
    await finished;
    await traySmoke(root);
    await upgradeSmoke({
      root,
      runtime,
      env,
      version,
      port,
      local,
      tokenPath,
      rejectNext: () => {
        failNext = true;
      },
    });
  }
  console.log(
    "Portable bridge",
    version,
    process.platform,
    process.arch,
    "passed launcher, assets, loopback, workspace, private storage and Godot checks",
  );
} finally {
  if (child && child.exitCode === null && child.signalCode === null) {
    const exited = once(child, "exit");
    child.kill();
    await exited;
  }
  server.close();
  rmSync(temp, { recursive: true, force: true, maxRetries: 4 });
}
