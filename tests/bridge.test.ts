import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer, type RequestListener } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { atEnd } from "./atEnd.ts";
import { freePort } from "./ports.ts";

// The bridge is untyped JavaScript.
const { createAllowance, dailyLimit, describe } = await import(
  String("../packaging/allowance.mjs")
);
const { readBody, readJson, safeHeaders } = await import(
  String("../packaging/answers.mjs")
);
function folder(t: test.TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "orchard-bridge-"));
  atEnd(t, () => rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
  return dir;
}
async function serve(t: test.TestContext, handler: RequestListener) {
  const server = createServer(handler).listen(0, "127.0.0.1");
  await once(server, "listening");
  atEnd(t, () => {
    server.closeAllConnections();
    server.close();
  });
  return (server.address() as AddressInfo).port;
}
/** Runs a program until the test ends, and collects what it says. */
function program(
  t: test.TestContext,
  file: string,
  args: string[],
  env: Record<string, string>,
) {
  const child = spawn(process.execPath, [resolve(file), ...args], {
    env: {
      ...process.env,
      // Never finds, and so never asks, a real provider.
      WRITER_CODEX: "unavailable",
      WRITER_CLAUDE: "unavailable",
      OLLAMA_URL: "http://127.0.0.1:1",
      ...env,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const said = { out: "", err: "" };
  child.stdout.on("data", (data) => (said.out += data));
  child.stderr.on("data", (data) => (said.err += data));
  const ended = once(child, "exit").then(([code]) => code as number);
  atEnd(t, async () => {
    child.kill();
    await ended;
  });
  return { child, said, ended };
}

test("prompts are counted per day, across restarts, and stop at the limit", (t) => {
  const file = join(folder(t), "allowance.json");
  let now = new Date(2026, 5, 1, 23, 50);
  const heard: unknown[] = [];
  const open = (limit: number) =>
    createAllowance({
      file,
      limit,
      now: () => now,
      changed: (info: unknown) => heard.push(info),
    });
  const first = open(2);
  first.take();
  assert.deepEqual(heard, [{ used: 1, limit: 2, paused: false }]);
  const again = open(2);
  again.take();
  assert.throws(() => again.take(), /daily limit of 2/);
  assert.deepEqual(again.info(), { used: 2, limit: 2, paused: false });
  now = new Date(2026, 5, 2, 0, 1);
  assert.equal(again.info().used, 0);
  again.take();
  again.pause(true);
  // Pausing also survives a restart, and holds without a limit.
  const open0 = open(0);
  assert.throws(() => open0.take(), /paused/);
  open0.pause(false);
  open0.take();
  assert.deepEqual(JSON.parse(readFileSync(file, "utf8")), {
    date: "2026-6-2",
    used: 2,
    paused: false,
  });
  writeFileSync(file, "{");
  assert.equal(open(5).info().used, 0);
});
test("the limit setting and the tray line", () => {
  assert.equal(dailyLimit(undefined), 0);
  assert.equal(dailyLimit("40"), 40);
  for (const bad of [-1, 1.5, "many", 1e9])
    assert.throws(() => dailyLimit(bad), /dailyPrompts/);
  assert.equal(describe(undefined), "");
  assert.equal(
    describe({ used: 1, limit: 0, paused: false }),
    "1 subscription prompt today",
  );
  assert.equal(
    describe({ used: 3, limit: 50, paused: true }),
    "Paused · 3 of 50 subscription prompts today",
  );
});
test("a page or script from the server can only be downloaded", () => {
  for (const type of [
    "application/json; charset=utf-8",
    "text/event-stream",
    "image/webp",
    "audio/mpeg",
  ])
    assert.deepEqual(safeHeaders(type, null), { "Content-Type": type });
  for (const type of [
    "text/html",
    "text/javascript",
    "image/svg+xml",
    "application/jsonp",
    "text/plainly",
  ])
    assert.deepEqual(safeHeaders(type, "inline"), {
      "Content-Type": "application/octet-stream",
      "Content-Disposition": "attachment",
    });
  assert.equal(
    safeHeaders("text/xml", 'attachment; filename="a.xml"')[
      "Content-Disposition"
    ],
    'attachment; filename="a.xml"',
  );
});
test("answers are read only up to a limit", async () => {
  const chunks = (count: number) =>
    new Response(
      new ReadableStream({
        start(ctl) {
          for (let i = 0; i < count; i++) ctl.enqueue(new Uint8Array(1000));
          ctl.close();
        },
      }),
    );
  assert.equal((await readBody(chunks(3), 3000)).length, 3000);
  await assert.rejects(readBody(chunks(4), 3000), /more than/);
  await assert.rejects(
    readBody(new Response("x", { headers: { "Content-Length": "9999" } }), 10),
    /more than/,
  );
  assert.deepEqual(await readJson(Response.json({ a: 1 })), { a: 1 });
});
test("the bridge guards its page, pauses prompts for the owner and names a taken port", async (t) => {
  let role = "owner";
  const upstream = await serve(t, (req, res) => {
    if (req.url === "/api/workspace")
      return res
        .setHeader("Content-Type", "application/json")
        .end(JSON.stringify({ user: { role }, rev: 1, project: {} }));
    if (req.url === "/api/evil")
      return res
        .setHeader("Content-Type", "text/html")
        .end("<script>alert(1)</script>");
    if (req.url === "/api/prompt")
      return res
        .setHeader("Content-Type", "application/json")
        .end(JSON.stringify({ prompt: "Hi", messages: [], sources: [] }));
    res.writeHead(404).end();
  });
  const dir = folder(t),
    port = await freePort();
  const env = {
    BRIDGE_PORT: String(port),
    WRITER_APP_URL: "http://127.0.0.1:" + upstream,
    DATA_DIR: dir,
  };
  const bridge = program(t, "bridge.mjs", [], env);
  await Promise.race([once(bridge.child.stdout, "data"), bridge.ended]);
  assert.match(bridge.said.out, /ready/, bridge.said.err);
  const base = "http://127.0.0.1:" + port;
  const call = (path: string, body?: object) =>
    fetch(base + path, {
      headers: {
        "X-Writer": "1",
        "Content-Type": "application/json",
        ...(body && { Origin: base }),
      },
      method: body ? "POST" : "GET",
      body: body && JSON.stringify(body),
    });

  const evil = await call("/api/evil");
  assert.equal(evil.headers.get("content-type"), "application/octet-stream");
  assert.equal(evil.headers.get("content-disposition"), "attachment");

  const pause = async (paused: boolean) =>
    (await call("/api/bridge-pause", { paused })).json();
  assert.deepEqual(await pause(true), { used: 0, limit: 0, paused: true });
  const providers = await (await call("/api/providers")).json();
  assert.equal(providers.allowance.paused, true);
  const chat = { model: "ChatGPT · Codex", stream: false };
  const refused = await call("/api/chat", chat);
  assert.equal(refused.status, 429);
  assert.match((await refused.json()).error, /paused/);
  await pause(false);
  // Counted, although no program is installed to answer it.
  assert.equal((await call("/api/chat", chat)).status, 502);
  assert.equal((await (await call("/api/providers")).json()).allowance.used, 1);
  role = "editor";
  assert.equal((await call("/api/bridge-pause", { paused: true })).status, 403);

  // A second copy on the same port says so and ends.
  const second = program(t, "bridge.mjs", [], { ...env, DATA_DIR: folder(t) });
  assert.equal(await second.ended, 1);
  assert.match(second.said.err, new RegExp("Port " + port + " is already"));
  assert.doesNotMatch(second.said.out, /ready/);
  const launch = async (taken: number) => {
    const home = folder(t);
    const run = program(
      t,
      "packaging/launcher.mjs",
      ["--no-open", "--bridge-port", String(taken)],
      { ORCHARD_HOME: home, XDG_STATE_HOME: home, LOCALAPPDATA: home },
    );
    assert.equal(await run.ended, 1);
    return run.said.err;
  };
  assert.match(await launch(port), /Desktop Bridge is already running at/);
  assert.match(await launch(upstream), /in use by another program/);
});
