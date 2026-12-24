import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import test from "node:test";
import { setTimeout as wait } from "node:timers/promises";
import { Helper } from "../server/helper.ts";
import { describe } from "../server/log.ts";

const code = (text: string) =>
  new URL("data:text/javascript," + encodeURIComponent(text));
const helper = (text: string, workerData?: unknown) =>
  new Helper(
    code(
      'import { parentPort, workerData } from "node:worker_threads";' + text,
    ),
    { workerData, resourceLimits: { maxOldGenerationSizeMb: 64 } },
  );
const echo = 'parentPort.on("message", (x) => parentPort.postMessage(x));';

test(
  "a helper that breaks down leaves the server alone",
  // Windows has no such signals between processes.
  { skip: process.platform === "win32" },
  async () => {
    const broken = helper('process.kill(process.pid, "SIGABRT");');
    const [error] = await once(broken, "error").catch((error) => [error]);
    assert.equal(error.code, "ERR_WORKER_OUT_OF_MEMORY");
    await broken.terminate();
    const next = helper(echo);
    next.postMessage("still here");
    assert.deepEqual(await once(next, "message"), ["still here"]);
    await next.terminate();
  },
);

test("mistakes and memory limits arrive as with a worker", async () => {
  const heard = async (one: Helper) => {
    const list: string[] = [];
    one.on("message", () => list.push("message"));
    one.on("error", (e) => list.push(`${e.name} ${e.code} ${e.message}`));
    await new Promise<void>((done) => one.once("exit", done));
    return list;
  };
  const [mistake, full, quiet] = await Promise.all([
    heard(helper('throw new RangeError("too far");')),
    heard(helper("const all = []; for (;;) all.push([all.length]);")),
    heard(helper("")),
  ]);
  assert.deepEqual(mistake, ["RangeError undefined too far"]);
  assert.equal(full.length, 1);
  assert.match(full[0], /ERR_WORKER_OUT_OF_MEMORY/);
  assert.deepEqual(quiet, []);
});

test("large files arrive whole, also right before the end", async () => {
  const file = new Uint8Array(40_000_000).fill(7),
    small = new Uint8Array([1, 2, 3]);
  const one = helper(
    `const { file, more } = workerData;
     const sum = file.reduce((a, b) => a + b, 0);
     const back = new Uint8Array(30_000_000).fill(9);
     parentPort.postMessage({ sum, small: more.get("small"), back }, [back.buffer]);`,
    { file, more: new Map([["small", small]]) },
  );
  const [answer] = await once(one, "message");
  assert.equal(answer.sum, 280_000_000);
  assert.deepEqual([...answer.small], [1, 2, 3]);
  assert.equal(answer.back.length, 30_000_000);
  assert.ok(answer.back.every((x: number) => x === 9));
  // The server keeps its own copy.
  assert.equal(file.length, 40_000_000);
  await one.terminate();
});

test("a helper learns no passwords or keys", async () => {
  process.env.WRITER_PASSWORD = "a password of the server";
  try {
    const one = helper("parentPort.postMessage({ ...process.env });");
    const [env] = await once(one, "message");
    assert.ok(!JSON.stringify(env).includes("a password of the server"));
    assert.ok(Object.keys(env).some((x) => /^path$/i.test(x)));
    await one.terminate();
  } finally {
    delete process.env.WRITER_PASSWORD;
  }
});

test("a busy helper ends when the server is gone", async () => {
  const worker = code(
    `import { parentPort } from "node:worker_threads";
     parentPort.postMessage(process.pid);
     for (;;);`,
  );
  const server = spawn(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `import { Helper } from ${JSON.stringify(new URL("../server/helper.ts", import.meta.url).href)};
       const one = new Helper(new URL(${JSON.stringify(worker.href)}), {
         workerData: 0, resourceLimits: {} });
       one.on("message", (pid) => console.log(pid));`,
    ],
    { stdio: ["ignore", "pipe", "inherit"] },
  );
  const pid = Number(String((await once(server.stdout, "data"))[0]));
  const alive = () => {
    try {
      return process.kill(pid, 0);
    } catch {
      return false;
    }
  };
  assert.ok(pid > 0 && alive());
  server.kill("SIGKILL");
  for (let i = 0; i < 100 && alive(); i++) await wait(50);
  assert.ok(!alive());
});

test("a server waits for the end of a resting helper", async () => {
  const server = spawn(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `import { Helper } from ${JSON.stringify(new URL("../server/helper.ts", import.meta.url).href)};
       const one = new Helper(new URL(${JSON.stringify(code('import { parentPort } from "node:worker_threads";' + echo).href)}), {
         workerData: 0, resourceLimits: {} });
       one.postMessage("on");
       await new Promise((done) => one.once("message", done));
       one.unref();
       await one.terminate();
       console.log("closed in order");`,
    ],
    { stdio: ["ignore", "pipe", "inherit"] },
  );
  let said = "";
  server.stdout.on("data", (x) => (said += x));
  const [status] = await once(server, "close");
  assert.equal(said.trim(), "closed in order");
  assert.equal(status, 0);
});

test("a helper that can't start says so and leaves the server alone", async () => {
  const node = process.execPath;
  let one: Helper;
  try {
    process.execPath = node + "-is-not-here";
    one = helper(echo);
  } finally {
    process.execPath = node;
  }
  one.on("error", () => assert.fail("Memory is not the reason"));
  one.postMessage("lost");
  await once(one, "exit");
  await one.terminate();
  const next = helper(echo);
  next.postMessage("works again");
  assert.deepEqual(await once(next, "message"), ["works again"]);
  await next.terminate();
});

test("the log can still tell which mistakes may quote a manuscript", async () => {
  const one = helper('setImmediate(() => JSON.parse("Once upon a time"));');
  const [error] = await once(one, "error").catch((error) => [error]);
  assert.ok(error instanceof SyntaxError);
  assert.ok(!JSON.stringify(describe(error)).includes("Once"));
  await one.terminate();
});

test("a thrown value that is no error is not repeated", async () => {
  const one = helper('setImmediate(() => { throw "Once upon a time"; });');
  const [error] = await once(one, "error").catch((error) => [error]);
  assert.ok(error instanceof Error);
  assert.ok(!JSON.stringify(describe(error)).includes("Once"));
  await one.terminate();
});
