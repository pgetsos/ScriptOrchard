import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { once } from "node:events";
import { join, resolve } from "node:path";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { setTimeout as wait } from "node:timers/promises";
import { createInterface } from "node:readline";
const windows = process.platform === "win32";
export const system =
  ({ win32: "windows", darwin: "macos" }[process.platform] || "linux") +
  "-" +
  process.arch;
export async function traySmoke(root) {
  // On Linux it needs xvfb-run and GTK, so it runs only when asked for.
  if (!windows && !process.env.WRITER_TRAY_TEST) return;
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
        "3 of 50 subscription prompts today",
        "yes",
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
  const archive =
    "ScriptOrchard-DesktopBridge-" +
    version +
    "-" +
    system +
    (windows ? ".zip" : ".tar.gz");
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
  // Only this folder trusts the throw-away key.
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  writeFileSync(
    join(root, "app/packaging/update-key.pub"),
    publicKey.export({ type: "spki", format: "pem" }),
  );
  const data = readFileSync(archivePath);
  const signed = Buffer.from(
    JSON.stringify({
      format: 1,
      product: "bridge",
      version,
      files: [
        {
          name: archive,
          size: data.length,
          sha256: createHash("sha256").update(data).digest("hex"),
        },
      ],
    }),
  );
  writeFileSync(join(root, "qa-manifest"), signed);
  const signWith = (key) =>
    writeFileSync(
      join(root, "qa-signature"),
      sign(null, signed, key).toString("base64"),
    );
  signWith(generateKeyPairSync("ed25519").privateKey);
  // An interrupted update and a damaged marker must not stop the program.
  mkdirSync(join(root, ".updates/slot-broken"), { recursive: true });
  writeFileSync(join(root, ".updates/current.json"), "{");
  const test = String.raw`
  import {readFileSync} from "node:fs";
  import {createHash} from "node:crypto";
  const sha=b=>createHash("sha256").update(b).digest("hex");
  const data=readFileSync(process.env.QA_ARCHIVE);
  const name=process.env.QA_NAME;
  const sums=Buffer.from(sha(data)+"  "+name+"\n");
  const asset=(id,name,b)=>({id,name,state:"uploaded",size:b.length,digest:"sha256:"+sha(b)});
  const extra=n=>readFileSync(n===3?"qa-manifest":"qa-signature");
  const release=()=>({tag_name:"v"+process.env.QA_VERSION,assets:[asset(1,name,data),asset(2,"SHA256SUMS",sums),
   asset(3,"UPDATE-MANIFEST.json",extra(3)),asset(4,"UPDATE-MANIFEST.json.sig",extra(4))]});
  const real=global.fetch;
  global.fetch=async (url,options)=>{
   if(!String(url).startsWith("https://api.github.com/"))return real(url,options);
   const endpoint=url.split("/").pop();
   const response=new Response(endpoint==="1"?data:endpoint==="2"?sums:+endpoint?extra(+endpoint):JSON.stringify(release()));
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
    await until("not signed by Script Orchard");
    assert.ok(!existsSync(join(root, ".updates/slot-broken")));
    signWith(privateKey);
    proc.stdin.write("check\n");
    await until("Available " + version);
    rejectNext();
    proc.stdin.write("update\n");
    await until("Previous version restored");
    assert.equal(readFileSync(marker, "utf8"), "{");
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
      "Verified refusal of a wrong signature, real package rollback, retry, retained settings, token and active version after restart.",
    );
  } finally {
    lines.close();
    if (proc.exitCode === null) {
      proc.kill();
      await once(proc, "exit").catch(() => {});
    }
  }
}
