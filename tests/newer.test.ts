import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { blank, newScene } from "../shared/model.ts";
import { isNewer, leftOut } from "../shared/newer.ts";
import { schema } from "../shared/schema.ts";
import { sampleProject } from "../server/sample.ts";
import { encodeRevision, readRevision } from "../server/revisions.ts";
import { freePorts } from "./ports.ts";

const [port] = await freePorts(1);
const read = (project: unknown) => {
  const raw = JSON.parse(JSON.stringify(project));
  return leftOut(raw, schema.parse(raw));
};

test("a project from this version loses nothing", () => {
  assert.deepEqual(read(blank()), []);
  assert.deepEqual(read(sampleProject()), []);
});

test("parts that are not known are named once, with the number of places", () => {
  const p = blank() as any;
  const [chapter] = p.acts[0].chapters;
  chapter.scenes.push(newScene(), newScene());
  for (const scene of chapter.scenes) scene.soundDesign = "wind";
  chapter.scenes[0].mood = { colour: "blue" };
  chapter.scenes[1].mood = "";
  chapter.scenes[2].mood = {};
  p.reading_plan = [1];
  p.publishing = { audiobook: "yes" };
  p.entries.push({
    id: "e",
    title: "Nell",
    category: "Characters",
    body: "",
    tags: [],
    aliases: [],
    always: false,
    manual: false,
    constructor2: 5,
  });
  const lost = read(p);
  assert.ok(lost.includes("sound design in 3 scenes"), lost.join());
  assert.ok(lost.includes("mood in 1 scene"), lost.join());
  assert.ok(lost.includes("reading plan"), lost.join());
  assert.ok(lost.includes("audiobook in publishing"), lost.join());
  assert.ok(lost.includes("constructor2 in 1 Codex entry"), lost.join());
  assert.equal(lost.length, 5);
});

test("keys with special names and very many keys are harmless", () => {
  const raw = JSON.parse(
    JSON.stringify(blank()).replace(
      "{",
      '{"__proto__":{"x":1},"constructor":"y",',
    ),
  );
  assert.deepEqual(leftOut(raw, schema.parse(raw)).length, 2);
  const many = blank() as any;
  for (let i = 0; i < 100_000; i++) many["k" + i] = 1;
  assert.equal(read(many).length, 500);
});

test("a file can say that it needs a newer version", () => {
  assert.equal(isNewer({ ...blank(), version: 2 }), true);
  assert.equal(isNewer({ format: "ScriptOrchard/2", project: {} }), true);
  assert.equal(
    isNewer({ format: "ScriptOrchard/1", project: { version: 3 } }),
    true,
  );
  for (const other of [null, 5, "x", [], {}, blank(), { version: "2" }])
    assert.equal(isNewer(other), false);
  assert.equal(isNewer({ format: "ScriptOrchard/1", project: blank() }), false);
});

test("a newer backup is restored only when its owner accepts the loss", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "orchard-newer-"));
  const password = crypto.randomUUID();
  const child = spawn(process.execPath, ["server/main.ts"], {
    env: {
      ...process.env,
      PORT: String(port),
      HOST: "127.0.0.1",
      DATA_DIR: dir,
      WRITER_PASSWORD: password,
      SEED_PATH: "",
      OLLAMA_URL: "http://127.0.0.1:1",
      BACKUP_SCHEDULE: "off",
    },
    stdio: ["ignore", "pipe", "inherit"],
  });
  t.after(async () => {
    if (child.exitCode === null) {
      child.kill();
      await once(child, "exit");
    }
    rmSync(dir, { recursive: true, force: true });
  });
  await once(child.stdout, "data");
  let cookie = "";
  const call = (path: string, data?: unknown, type = "application/json") =>
    fetch(`http://127.0.0.1:${port}/api/${path}`, {
      method: data === undefined ? "GET" : "POST",
      headers: { cookie, "X-Writer": "1", "Content-Type": type },
      body: data === undefined ? undefined : JSON.stringify(data),
    });
  const login = await call("login", { name: "owner", password });
  assert.equal(login.status, 200);
  cookie = login.headers.get("set-cookie")!.split(";")[0];

  const [name] = await (await call("copies", { password })).json();
  const db = new DatabaseSync(join(dir, "backups", name));
  const row = db
    .prepare("SELECT id,body FROM revisions ORDER BY id DESC LIMIT 1")
    .get()!;
  const project = readRevision(row.body);
  project.title = "From the future";
  project.acts[0].chapters[0].scenes[0].soundDesign = "wind";
  db.prepare("UPDATE revisions SET body=? WHERE id=?").run(
    encodeRevision(project),
    row.id,
  );
  db.close();

  const current = async () => await (await call("project")).json();
  const before = await current();
  const request = { password, name, rev: before.rev };
  const refused = await call("copies", request);
  assert.equal(refused.status, 409);
  const answer = await refused.json();
  assert.deepEqual(answer.lost, ["sound design in 1 scene"]);
  assert.match(answer.error, /sound design in 1 scene/);
  assert.deepEqual(await current(), before);
  // No safety copy is made for a restore that did not happen.
  assert.equal((await (await call("copies")).json()).length, 1);

  assert.equal(
    (await call("copies", { ...request, accept: true })).status,
    200,
  );
  assert.equal((await current()).project.title, "From the future");

  // A file that says it is newer is not called invalid.
  const preview = async (file: unknown) =>
    await call("preview", file, "application/octet-stream");
  const newer = await preview({ ...blank(), version: 2 });
  assert.equal(newer.status, 400);
  assert.match((await newer.json()).error, /newer version/);
  assert.match((await (await preview({})).json()).error, /^Invalid file/);
});
