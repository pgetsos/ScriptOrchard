import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { get, type IncomingMessage } from "node:http";
import { selfContained } from "../server/media.ts";
import { newScene } from "../shared/model.ts";
import { copy } from "../shared/patch.ts";
import { startApp, type RunningApp } from "./inProcess.ts";

const megabyte = 1024 * 1024;
const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));
const entry = (title: string, more: object = {}) => ({
  id: crypto.randomUUID(),
  title,
  category: "Characters",
  tags: [],
  aliases: [],
  body: "",
  always: false,
  manual: false,
  ...more,
});
/** Puts a recording into the project and names it in this many entries. */
function record(app: RunningApp, size: number, times: number) {
  const { store } = app,
    id = crypto.randomUUID();
  store.db
    .prepare(
      "INSERT INTO media VALUES('main',?,'Song','audio/wav',zeroblob(?))",
    )
    .run(id, size);
  const p = copy(store.head()!.project);
  for (let i = 0; i < times; i++)
    p.entries.push(entry("Entry " + i, { portrait: "media:" + id }));
  store.save(store.latest(), p, "Snapshot");
  return id;
}
/** Opens the download and takes nothing until it is told to. */
async function open(app: RunningApp, cookie: string) {
  const request = get(app.base + "/api/backup", { headers: { cookie } });
  const [answer] = (await once(request, "response")) as [IncomingMessage];
  answer.on("error", () => {});
  return answer;
}

test("a backup holds every file, and text about files stays text", async () => {
  const app = await startApp({ metricsToken: "m".repeat(40) });
  const warnings: string[] = [],
    note = (warning: Error) => void warnings.push(warning.name);
  process.on("warning", note);
  try {
    const { store } = app,
      owner = await app.login();
    const bytes = (n: number) =>
      Buffer.from(Array.from({ length: n }, (_, i) => i * 7));
    const add = store.db.prepare("INSERT INTO media VALUES('main',?,'x',?,?)");
    // One in several portions, and two that need padding.
    const files = new Map<string, string>();
    for (const [size, mime] of [
      [2 * megabyte + 1, "audio/wav"],
      [11, "image/png"],
      [0, "image/webp"],
    ] as const) {
      const id = crypto.randomUUID();
      add.run(id, mime, bytes(size));
      files.set(
        "media:" + id,
        `data:${mime};base64,` + bytes(size).toString("base64"),
      );
    }
    const [song, face, empty] = files.keys();
    const p = copy(store.head()!.project);
    p.title = `"portrait":"${face}"`;
    p.entries.push(
      entry("Ada", { portrait: face, body: `{"audio":"${song}"}` }),
      entry("Ben", { portrait: song }),
      entry("Cy", { portrait: empty }),
      entry("Gone", { portrait: "media:0123456789abcdef" }),
      entry("Di", { portrait: face }),
    );
    p.acts[0].chapters[0].scenes.push({
      ...newScene(),
      html: true,
      body: `<p>${song}</p>`,
    });
    // What the pieces have to add up to, by looking at every value.
    const whole = (value: any, key = ""): any =>
      typeof value === "string"
        ? (["portrait", "audio", "cover"].includes(key) && files.get(value)) ||
          value
        : Array.isArray(value)
          ? value.map((x) => whole(x))
          : value && typeof value === "object"
            ? Object.fromEntries(
                Object.entries(value).map(([k, v]) => [k, whole(v, k)]),
              )
            : value;
    const odd = {
      ...p,
      [`,"cover`]: face,
      [`{"portrait":"${face}","cover`]: face,
      cover: `\\"${face}`,
      takes: [{ audio: song }, { audio: [face] }],
    };
    const { pieces, repeated } = selfContained(store.db, "main", odd);
    let text = "";
    for await (const piece of pieces()) text += piece;
    assert.deepEqual(JSON.parse(text), whole(odd));
    assert.equal(repeated, 11 + 2 * megabyte + 1);

    store.save(store.latest(), p, "Snapshot");
    const saved = store.head()!.project;
    const r = await app.call("/api/backup", owner);
    assert.equal(r.status, 200);
    assert.match(r.headers.get("content-type")!, /^application\/json/);
    assert.match(
      r.headers.get("content-disposition")!,
      /attachment; filename="?script-orchard.json/,
    );
    const got = await r.json();
    assert.deepEqual(got, whole(saved));
    assert.equal(got.entries.at(-1).portrait, files.get(face));
    const head = await app.call("/api/backup", owner, undefined, "HEAD");
    assert.equal(head.status, 200);
    assert.deepEqual(warnings, []);
  } finally {
    process.off("warning", note);
    await app.stop();
  }
});

test("a large backup is sent at the speed of whoever takes it", async () => {
  const app = await startApp();
  try {
    const owner = await app.login(),
      ann = await app.person("ann", "editor");
    // More than fits into one string.
    record(app, 16 * megabyte, 26);
    const memory = () => process.memoryUsage().arrayBuffers;
    const before = memory();

    const slow = await open(app, owner);
    assert.equal(slow.statusCode, 200);
    await pause(300);
    assert.ok(memory() - before < 60 * megabyte, "it waits for the client");
    // The others, and other exports of the same person, go on.
    for (const who of [owner, ann, owner, ann])
      assert.equal((await app.call("/api/text", who)).status, 200);

    // A client that leaves makes room for the next one.
    slow.destroy();
    const answer = await open(app, owner);
    assert.equal(answer.statusCode, 200);
    let size = 0,
      peak = 0;
    for await (const chunk of answer) {
      size += chunk.length;
      peak = Math.max(peak, memory() - before);
    }
    assert.ok(answer.complete);
    assert.ok(size > (26 * 16 * megabyte * 4) / 3);
    assert.ok(peak < 250 * megabyte, `held ${peak} bytes`);
  } finally {
    // One that is under way doesn't keep the server from stopping.
    const last = await open(app, await app.login());
    const began = performance.now();
    await app.stop();
    assert.ok(performance.now() - began < 5000);
    assert.ok(!last.complete);
  }
});

test("a project too large for a file says so before any is read", async () => {
  const app = await startApp();
  try {
    const owner = await app.login();
    const ask = async (path: string) => {
      const r = await app.call(path, owner);
      return { status: r.status, ...((await r.json()) as { error?: string }) };
    };
    const song = record(app, 40 * megabyte, 28);
    const backup = await ask("/api/backup");
    assert.equal(backup.status, 413);
    assert.match(backup.error!, /same large files.*portable project/);
    // That holds each file once.
    assert.equal((await ask("/api/portable")).status, 200);

    record(app, 60 * megabyte, 1);
    const portable = await ask("/api/portable");
    assert.equal(portable.status, 400);
    assert.match(portable.error!, /larger than 128 MiB.*Remove files/);

    app.store.db.prepare("DELETE FROM media WHERE id=?").run(song);
    const missing = await ask("/api/portable");
    assert.equal(missing.status, 400);
    assert.match(missing.error!, /is missing/);
  } finally {
    await app.stop();
  }
});
