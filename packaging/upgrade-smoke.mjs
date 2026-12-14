import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { once } from "node:events";
import { join, resolve } from "node:path";
import { writeFileSync, readFileSync, existsSync } from "node:fs";
import { setTimeout as wait } from "node:timers/promises";
import { createInterface } from "node:readline";
const windows = process.platform === "win32";
export async function traySmoke(root) {
  if (!windows && !process.env.GITHUB_ACTIONS) return;
  const child = spawn(
    windows ? join(root, "ScriptOrchard.exe") : "xvfb-run",
    windows ? ["--tray"] : ["-a", "/usr/bin/python3", "app/packaging/tray.py"],
    {
      cwd: root,
      windowsHide: true,
      stdio: ["pipe", "pipe", "inherit"],
      timeout: 18000,
    },
  );
  try {
    child.stdin.on("error", () => {});
    const result = once(child, "exit");
    child.stdin.write(
      [
        "Script Orchard",
        "Connected",
        "Codex",
        "Claude",
        "Version mismatch",
        "Available",
        "yes",
        "yes",
        "url",
        "",
      ].join("\t") + "\n",
    );
    await wait(1800);
    assert.equal(child.exitCode, null, "Tray exited before status update");
    child.stdin.end();
    assert.equal((await result)[0], 0);
    console.log("Tray accepted a status update and closed.");
  } finally {
    if (child.exitCode === null) child.kill();
  }
}
export async function upgradeSmoke({
  root,
  runtime,
  env,
  version,
  port,
  local,
  tokenPath,
  rejectNext,
}) {
  const suffix = windows ? "windows-x64.zip" : "linux-x64.tar.gz";
  const archive = "ScriptOrchard-DesktopBridge-" + version + "-" + suffix;
  const archivePath = resolve("release/packages", archive);
  const config = join(root, "bridge.json");
  const expectedToken = readFileSync(tokenPath, "utf8");
  const original = JSON.stringify({
    port: +port,
    bridgePort: +local,
    tokenFile: tokenPath,
    openBrowser: false,
  });
  writeFileSync(config, original);
  const meta = join(root, "app/package.json");
  const pkg = JSON.parse(readFileSync(meta, "utf8"));
  // Simulate an older installation in the disposable extracted folder.
  pkg.version = "0.0.0";
  writeFileSync(meta, JSON.stringify(pkg));
  writeFileSync(
    join(root, "app/packaging/release.json"),
    JSON.stringify({ repository: "fixture/bridge" }),
  );
  const test = String.raw`
  import {readFileSync} from "node:fs";
  import {createHash} from "node:crypto";
  const sha=b=>createHash("sha256").update(b).digest("hex");
  const data=readFileSync(process.env.QA_ARCHIVE);
  const name=process.env.QA_NAME;
  const sums=Buffer.from(sha(data)+"  "+name+"\n");
  const asset=(id,name,b)=>({id,name,state:"uploaded",size:b.length,digest:"sha256:"+sha(b)});
  const manifest={tag_name:"v"+process.env.QA_VERSION,assets:[asset(1,name,data),asset(2,"SHA256SUMS",sums)]};
  const real=global.fetch;
  global.fetch=async (url,options)=>{
   if(!String(url).startsWith("https://api.github.com/"))return real(url,options);
   const endpoint=url.split("/").pop();
   const response=new Response(endpoint==="1"?data:endpoint==="2"?sums:JSON.stringify(manifest));
   Object.defineProperty(response,"url",{value:url});
   return response;
  };
  process.argv=[process.execPath,"entry.mjs","--console"];
  await import("./app/packaging/entry.mjs");
 `;
  const proc = spawn(runtime, ["--input-type=module", "-e", test], {
    cwd: root,
    env: {
      ...env,
      QA_NAME: archive,
      QA_ARCHIVE: archivePath,
      QA_VERSION: version,
    },
    stdio: ["pipe", "pipe", "inherit"],
    windowsHide: true,
  });
  let log = [];
  const lines = createInterface({ input: proc.stdout });
  lines.on("line", (line) => log.push(line));
  async function until(text) {
    for (let i = 0; i < 600; i++) {
      if (log.some((l) => l.includes(text))) {
        log = [];
        return;
      }
      if (proc.exitCode !== null) break;
      await wait(100);
    }
    throw Error("Did not reach " + text + " · " + log.slice(-3).join(" / "));
  }
  const marker = join(root, ".updates/current.json");
  try {
    await until("Available " + version);
    rejectNext();
    proc.stdin.write("update\n");
    await until("Previous version restored");
    assert.ok(!existsSync(marker));
    assert.equal(
      (await fetch("http://127.0.0.1:" + local + "/health")).status,
      200,
    );
    proc.stdin.write("update\n");
    await until("Updated to " + version);
    proc.stdin.write("auto\n");
    await until("Up to date");
    assert.equal(
      JSON.parse(readFileSync(join(root, ".updates/options.json"), "utf8"))
        .auto,
      true,
    );
    assert.ok(existsSync(marker));
    assert.equal(readFileSync(config, "utf8"), original);
    assert.equal(readFileSync(tokenPath, "utf8"), expectedToken);
    const selected = execFileSync(
      runtime,
      ["app/packaging/entry.mjs", "--version"],
      { cwd: root, encoding: "utf8", windowsHide: true },
    );
    assert.ok(selected.includes(version));
    const exit = once(proc, "exit", { signal: AbortSignal.timeout(10000) });
    proc.stdin.write("quit\n");
    assert.equal((await exit)[0], 0);
    console.log(
      "Verified real package rollback, retry, retained settings, token and active version after restart.",
    );
  } finally {
    lines.close();
    if (proc.exitCode === null) {
      proc.kill();
      await once(proc, "exit").catch(() => {});
    }
  }
}
