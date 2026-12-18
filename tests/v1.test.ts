import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as wait } from "node:timers/promises";
import { fromFountain, fountain } from "../server/fountain.ts";
import { blank, newScene, outline } from "../server/model.ts";
import { openStore } from "../server/storage.ts";
import { createQueue, queueTables } from "../server/jobs.ts";
import {
  freshGame,
  advance,
  reasons,
  start,
  line,
  choice,
} from "../server/game.ts";
import { proof } from "../server/proof.ts";
import { migrate } from "../server/migrate.ts";
import { factors, totp } from "../server/factors.ts";
test("Fountain preserves scene breaks, dialogue and synopses", () => {
  const p = fromFountain(
    "Title: Road\nAuthor: Me\n\n# North\n## Act one\nEXT. ROAD - DAY\n= The hitchhiker\n\nSAM\nHello\n\n.Elsewhere\n\nShe walks.",
  );
  assert.equal(p.title, "Road");
  const scenes = outline(fromFountain(fountain(p, (s) => s.body))).map(
    (r) => r.scene,
  );
  assert.equal(scenes.length, 2);
  assert.equal(scenes[0].summary, "The hitchhiker");
  assert.equal(scenes[0].body, "SAM\nHello");
  assert.equal(scenes[1].title, "Elsewhere");
});
test("authenticator matches RFC vector and rejects replay", () => {
  const db = new DatabaseSync(":memory:");
  migrate(db, ":memory:");
  const secret = Buffer.from("12345678901234567890");
  assert.equal(totp(secret, 1), "287082");
  db.prepare("INSERT INTO factors VALUES(?,?,?,?)").run(
    "test",
    secret,
    -1,
    "[]",
  );
  const auth = factors(db),
    code = totp(secret, Math.floor(Date.now() / 30000));
  assert.ok(auth.verify("test", code));
  assert.ok(!auth.verify("test", code));
  db.close();
});
test("failed migration rolls back schema and version", () => {
  const db = new DatabaseSync(":memory:");
  assert.throws(() =>
    migrate(db, ":memory:", ["CREATE TABLE extras(id INT)", "INVALID"]),
  );
  assert.equal(db.prepare("PRAGMA user_version").get()?.user_version, 0);
  assert.equal(
    db.prepare("SELECT name FROM sqlite_master WHERE name='extras'").get(),
    undefined,
  );
  db.close();
});
test("queue resumes after interruption, holds and records model usage", async () => {
  const db = new DatabaseSync(":memory:"),
    p = blank(),
    key = outline(p)[0].scene.id;
  migrate(db, ":memory:");
  const service = async () => "Hello";
  const q = createQueue(db, service);
  q.perform("main", { action: "pause" });
  q.perform(
    "main",
    {
      action: "enqueue",
      model: "test",
      tasks: [{ scene: key, type: "Review", label: "test", prompt: "hi" }],
    },
    p,
  );
  db.exec("UPDATE jobs SET state='working'");
  q.close();
  const next = createQueue(db, service);
  try {
    assert.equal(next.list("main").jobs[0].state, "queued");
    next.perform("main", { action: "resume" });
    for (let i = 0; i < 50 && !next.list("main").stats.length; i++)
      await wait(100);
    assert.equal(next.list("main").jobs[0].answer, "Hello");
    assert.equal(next.list("main").stats[0].successes, 1);
  } finally {
    next.close();
    db.close();
  }
});
test("objectives, failure and destination conditions use post-choice state", () => {
  const g = freshGame(),
    a = line(""),
    b = line(""),
    c = choice();
  const gate = { variable: "key", op: "=" as const, value: 1 };
  g.variables.push({
    id: "key",
    title: "Key",
    kind: "Item",
    character: "",
    initial: 0,
  });
  b.requirements = [gate];
  c.target = b.id;
  a.choices = [c];
  g.lines = [a, b];
  g.quests.push({
    id: "q",
    title: "Lost",
    objectives: "",
    requirements: "",
    conditions: [],
    effects: [],
    rewards: "",
    dependencies: [],
    failure: [gate],
    steps: [
      { id: "s", title: "Key needed", optional: false, conditions: [gate] },
    ],
  });
  const s = start(g);
  assert.ok(reasons(g, s, c).length);
  c.effects = [{ ...gate, op: "add" }];
  c.quest = "q";
  assert.ok(reasons(g, s, c).includes("Key needed"));
  c.quest = "";
  assert.deepEqual(advance(g, s, c).failed, ["q"]);
});
test("proofreader detects repeated words and respects Codex names", () => {
  const hits = proof("He he walks with Frandalor.", ["Frandalor"]);
  assert.ok(hits.some((h) => h.hint === "Repeated word"));
  assert.ok(!hits.some((h) => h.word === "Frandalor"));
});
test("large manuscript save and recovery with a thousand scenes", () => {
  const store = openStore(":memory:"),
    p = blank();
  p.acts[0].chapters[0].scenes = Array.from({ length: 1000 }, () => ({
    ...newScene(),
    body: "The train leaves. ".repeat(180),
  }));
  const rev = store.save(store.latest(), p, "Snapshot");
  assert.ok(rev);
  assert.equal(outline(store.load(rev)!.project).length, 1000);
  store.close();
});

test("the Desktop Bridge and the workspace have the same queue tables", () => {
  const workspace = new DatabaseSync(":memory:"),
    bridge = new DatabaseSync(":memory:");
  migrate(workspace, ":memory:");
  bridge.exec(queueTables);
  for (const table of ["jobs", "measurements", "holds"]) {
    const columns = (db: DatabaseSync) =>
      db.prepare("SELECT name,type,pk FROM pragma_table_info(?)").all(table);
    assert(columns(bridge).length > 0);
    assert.deepEqual(columns(bridge), columns(workspace));
  }
});
