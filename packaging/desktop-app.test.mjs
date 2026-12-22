import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import {
  copyFileSync,
  constants,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { FuseState, getCurrentFuseWire } from "@electron/fuses";
import { bundleApp, harden } from "./standalone/bundle.mjs";

const require = createRequire(import.meta.url);
const {
  checkRequest,
  localFile,
  requests,
} = require("./standalone/requests.cjs");
const { start } = require("./standalone/session.cjs");

function folder(t) {
  const dir = mkdtempSync(join(tmpdir(), "orchard-app-"));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
  return dir;
}
/** The staged app, with a stand-in for Electron and links to this checkout behind it. */
function stage(t) {
  const dir = folder(t),
    resources = join(dir, "resources");
  mkdirSync(resources);
  writeFileSync(join(resources, "default_app.asar"), "");
  const app = bundleApp(resources);
  mkdirSync(join(app, "node_modules/electron"), { recursive: true });
  copyFileSync(
    "packaging/fixtures/electron.cjs",
    join(app, "node_modules/electron/index.js"),
  );
  // CI runs the tests before the build, so the page is a stand-in as well.
  const workspace = join(resources, "workspace");
  mkdirSync(join(workspace, "dist"), { recursive: true });
  writeFileSync(join(workspace, "dist/index.html"), "<!doctype html>");
  for (const entry of readdirSync(".", { withFileTypes: true })) {
    const { name } = entry;
    if (/^(\.|dist$|release$|private$|data$)/.test(name)) continue;
    // Windows links folders without special rights, but not files.
    if (statSync(name).isDirectory())
      symlinkSync(resolve(name), join(workspace, name), "junction");
    else copyFileSync(name, join(workspace, name));
  }
  mkdirSync(join(resources, "runtime"));
  const node = join(
    resources,
    "runtime",
    process.platform === "win32" ? "node.exe" : "node",
  );
  if (process.platform === "win32")
    copyFileSync(process.execPath, node, constants.COPYFILE_FICLONE);
  else symlinkSync(process.execPath, node);
  return { dir, app };
}
async function run({ dir }, file, steps = "", args = []) {
  const script = join(dir, "steps.cjs");
  writeFileSync(script, steps);
  const child = spawn(process.execPath, [file, ...args], {
    env: {
      ...process.env,
      ORCHARD_FAKE: dir,
      ORCHARD_FAKE_STEPS: script,
      SCRIPT_ORCHARD_GODOT_DIR: undefined,
      WRITER_CODEX: "unavailable",
      WRITER_CLAUDE: "unavailable",
      OLLAMA_URL: "http://127.0.0.1:1",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let out = "",
    error = "";
  child.stdout.on("data", (data) => (out += data));
  child.stderr.on("data", (data) => (error += data));
  const [code] = await once(child, "close");
  const seen = out.match(/^SEEN (.*)$/m)?.[1];
  assert.ok(seen, out + error);
  return { code, error, seen: JSON.parse(seen) };
}

test("the staged window code opens a workspace and guards its requests", async (t) => {
  const staged = stage(t);
  const main = JSON.parse(readFileSync(join(staged.app, "package.json"))).main;
  assert.ok(existsSync(join(staged.app, main)));
  assert.ok(!existsSync(join(staged.dir, "resources/default_app.asar")));
  const godot = join(staged.dir, "My game");
  mkdirSync(godot);
  const steps = `
const assert = require("node:assert/strict");
const { writeFileSync } = require("node:fs");
module.exports = async ({ editor, request, electron, seen }) => {
  const origin = new URL(editor.webContents.mainFrame.url).origin;
  let headers;
  seen.addHeaders({ url: origin + "/", requestHeaders: { "X-Writer": "1" } }, (r) => (headers = r.requestHeaders));
  const status = async () => (await (await fetch(origin + "/api/godot-status", { headers })).json()).configured;
  assert.equal((await request("settings")).keep, 14);

  // Only the editor's own page may ask, and only for what is listed.
  for (const event of [{ sender: {} }, { senderFrame: { url: origin } }])
    await assert.rejects(request("settings", [], event), /Invalid desktop request/);
  for (const [action, args] of [["nothing"], ["toString"], ["location", ["elsewhere"]], ["linked", [{}]], ["settings", ["more"]]])
    await assert.rejects(request(action, args), /Invalid desktop request/);
  editor.webContents.mainFrame.url = "https://example.org/";
  await assert.rejects(request("settings"), /Invalid desktop request/);
  editor.webContents.mainFrame.url = origin + "/";

  const folder = ${JSON.stringify(godot)};
  electron.dialog.showOpenDialog = async () => ({ filePaths: [folder] });
  assert.equal(await request("godot"), null);
  assert.equal(await status(), false);
  await assert.rejects(request("godot", ["choose"]), /project\\.godot/);
  writeFileSync(folder + "/project.godot", "config_version=5");
  assert.equal(await request("godot", ["choose"]), folder);
  assert.equal(await status(), true);
  assert.equal(await request("godot", ["forget"]), null);
  assert.equal(await status(), false);
  assert.equal(await request("godot", ["choose"]), folder);
  editor.close();
};`;
  const first = await run(staged, join(staged.app, main), steps);
  assert.equal(first.code, 0, first.error);
  assert.deepEqual(first.seen.errors, []);
  assert.match(first.seen.shown.at(-1), /^(http:|\/projects)/);
  // No dictionary comes from the internet unless the person allows it.
  assert.equal(first.seen.dictionaries, "http://127.0.0.1:1/");

  // The next start remembers the folder, and the allowed dictionaries.
  const file = join(staged.dir, "profile/local/desktop.json");
  const saved = JSON.parse(readFileSync(file, "utf8"));
  writeFileSync(file, JSON.stringify({ ...saved, dictionaries: true }));
  const second = await run(
    staged,
    join(staged.app, main),
    `const assert = require("node:assert/strict");
module.exports = async ({ editor, request }) => {
  assert.equal(await request("godot"), ${JSON.stringify(godot)});
  editor.close();
};`,
  );
  assert.equal(second.code, 0, second.error);
  assert.equal(second.seen.dictionaries, undefined);
});
test("a long start shows a window that hides for prompts and can cancel", async (t) => {
  const staged = stage(t);
  const file = join(staged.app, "check.cjs");
  writeFileSync(
    file,
    `const assert = require("node:assert/strict");
const { setTimeout: wait } = require("node:timers/promises");
const { app, BrowserWindow } = require("electron");
const { waiting } = require("./packaging/standalone/native.cjs");
app.on("window-all-closed", () => {});
void (async () => {
  const quick = waiting(200);
  quick.done();
  await wait(300);
  assert.equal(BrowserWindow.all.length, 0);
  const slow = waiting(1);
  await wait(50);
  assert.equal(BrowserWindow.all.length, 1);
  await slow.during(async () => assert.equal(BrowserWindow.all.length, 0));
  await wait(50);
  assert.equal(slow.signal.aborted, false);
  BrowserWindow.all[0].close();
  assert.equal(slow.signal.aborted, true);
  app.exit(0);
})().catch((error) => { console.error(error); app.exit(1); });`,
  );
  const result = await run(staged, file);
  assert.equal(result.code, 0, result.error);
  assert.deepEqual(result.seen.shown, ["wait", "wait"]);
});
test("the start waits for a slow workspace, and ends when it stops or is cancelled", async (t) => {
  const root = folder(t);
  mkdirSync(join(root, "server"));
  const boot = (code, signal) => {
    writeFileSync(join(root, "server/main.ts"), code);
    return start({
      root,
      node: process.execPath,
      home: root,
      password: "a".repeat(64),
      settings: { folder: root, keep: 1, schedule: "off" },
      signal,
      prompt: assert.fail,
      onFailure: assert.fail,
    });
  };
  await assert.rejects(boot("process.exit(1)"), /could not start/);
  const ctl = new AbortController();
  const waiting = boot(
    'process.on("disconnect", () => process.exit(0)); setInterval(() => {}, 1000);',
    ctl.signal,
  );
  await wait(300);
  ctl.abort();
  assert.equal(await waiting, null);
  // It never answers the sign-in, then stops.
  await assert.rejects(
    boot(`import { createServer } from "node:http";
const server = createServer(() => setTimeout(() => process.exit(1), 200));
server.listen(0, "127.0.0.1", () => process.send!({ port: (server.address() as any).port, books: [] }));`),
    /could not start/,
  );
});
test("requests are checked one by one", () => {
  const good = {
    archive: ["move"],
    bind: ["book", "token"],
    configure: [{ keep: 3 }],
    getUpdate: ["file.rpm"],
    hosted: ["https://example.org"],
    install: [false],
    journal: ["book"],
    linked: ["book"],
    startup: ["last"],
    visit: ["book", [{ id: "book" }]],
    writeBack: ["book", new Uint8Array(1)],
  };
  // Every request that the editor can make is on the list, and the reverse.
  const offered = [
    ...readFileSync("packaging/standalone/preload.cjs", "utf8").matchAll(
      /\bcall\("(\w+)"/g,
    ),
  ].map((m) => m[1]);
  assert.deepEqual(offered.sort(), Object.keys(requests).sort());
  for (const action of offered) checkRequest(action, good[action] ?? []);
  for (const [action, ...args] of [
    ["archive", "delete"],
    ["bind", "book"],
    ["getUpdate", ["x"]],
    ["import", "/etc/passwd"],
    ["install"],
    ["journal", "", {}],
    ["journal", "book", []],
    ["startup", "constructor"],
    ["visit", "book", [null]],
    ["writeBack", "book", "text"],
    ["__proto__"],
  ])
    assert.throws(() => checkRequest(action, args), /Invalid/, action);
});
test("only files on this computer are opened", () => {
  const here = resolve("story.scriptorchard");
  assert.ok(localFile(here));
  assert.ok(!localFile(resolve("story.exe")));
  assert.ok(!localFile("story.scriptorchard"));
  assert.ok(!localFile(undefined));
  for (const start of ["\\\\server\\share\\", "//server/share/", "/\\server/"])
    assert.ok(!localFile(start + "story.scriptorchard"), start);
});
test("Electron cannot act as Node.js or accept a debugger", async (t) => {
  // Electron marks its switches with this text, a version and their number.
  const file = join(folder(t), "electron");
  writeFileSync(
    file,
    Buffer.concat([
      Buffer.from("program dL7pKGdnNz796PbbjQWNKmHXBZaB9tsX"),
      Buffer.of(1, 8),
      Buffer.from("10110001 end"),
    ]),
  );
  await harden(file);
  const { version: _, ...wire } = await getCurrentFuseWire(file);
  const on = Object.values(wire).map((state) => state === FuseState.ENABLE);
  assert.deepEqual(on, [false, true, false, false, false, false, false, true]);
});
