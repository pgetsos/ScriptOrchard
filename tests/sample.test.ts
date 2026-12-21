import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { schema } from "../server/schema.ts";
import { sampleProject } from "../server/sample.ts";
import { continuity, start, advance, available } from "../server/game.ts";
import { outline, mentions } from "../server/model.ts";
import { openStore } from "../server/storage.ts";
import { projectSummary } from "../server/projects.ts";

test("the sample project is valid and internally consistent", () => {
  const p = schema.parse(sampleProject());
  const rows = outline(p);
  assert.equal(p.title, "The Lantern Tide");
  assert.equal(p.acts.length, 1);
  assert.equal(p.acts[0].chapters.length, 2);
  assert.equal(rows.length, 5);
  assert(p.entries.length >= 6 && p.entries.length <= 8);
  assert(p.entries.every((e) => e.aliases.length));
  assert(p.goal && p.goal > 0);
  assert.deepEqual(continuity(p), []);
  const ids = new Set(p.entries.map((e) => e.id));
  for (const { scene } of rows) {
    assert(scene.html && scene.body.startsWith("<p>"), scene.title);
    const links = [...scene.body.matchAll(/data-codex="([^"]+)"/g)];
    assert(links.length, scene.title + " links the Codex");
    for (const [, ref] of links) assert(ids.has(ref), "known entry");
    assert(ids.has(scene.location!));
  }
  const mara = p.entries.find((e) => e.title === "Mara Vale")!;
  assert(mentions(mara, rows[0].scene.body));
  // Two sample projects never share identifiers.
  const other = sampleProject();
  assert(!other.entries.some((e) => ids.has(e.id)));
});

test("the sample conversation branches on a choice, a variable and a quest", () => {
  const g = sampleProject().game!;
  assert.equal(g.variables.length, 1);
  assert.equal(g.quests.length, 1);
  const first = g.lines[0];
  assert.equal(first.choices.length, 2);
  let s = start(g);
  s = advance(g, s, first.choices[1]);
  s = advance(g, s, g.lines.find((l) => l.id === s.at)!.choices[0]);
  const decide = g.lines.find((l) => l.id === s.at)!;
  assert(!available(g, s, decide.choices[0]), "Ivo needs trust to come");
  s = start(g);
  s = advance(g, s, first.choices[0]);
  s = advance(g, s, g.lines.find((l) => l.id === s.at)!.choices[0]);
  s = advance(g, s, decide.choices[0]);
  assert.deepEqual(s.done, [g.quests[0].id]);
});

test("project summaries count words and follow the latest revision", () => {
  const store = openStore(":memory:");
  try {
    const id = store.create(
      "The Lantern Tide",
      undefined,
      undefined,
      sampleProject(),
    );
    const first = projectSummary(store, id);
    // Only the blank project that every new workspace starts with is untouched.
    assert.equal(first.untouched, false);
    assert.equal(projectSummary(store, "main").untouched, true);
    assert.equal(first.title, "The Lantern Tide");
    assert(first.words > 300 && first.words < 2000, String(first.words));
    assert.equal(projectSummary(store, id), first, "cached");
    const { rev, project } = store.load(undefined, id)!;
    project.title = "Renamed";
    store.save(rev, project, "Rename", id);
    assert.equal(projectSummary(store, id).title, "Renamed");
  } finally {
    store.close();
  }
});

test("deleting a project removes its rows and never the last project", () => {
  const dir = mkdtempSync(join(tmpdir(), "nw-projects-"));
  const file = join(dir, "test.sqlite");
  try {
    let store = openStore(file);
    const id = store.create("Spare");
    store.db
      .prepare("INSERT INTO media VALUES(?,?,?,?,?)")
      .run(id, "m", "", "image/png", Buffer.from("x"));
    store.remove(id, "owner", "Spare");
    assert.equal(store.universe(id), undefined);
    assert.equal(store.load(undefined, id), undefined);
    const count = (sql: string, ...args: string[]) =>
      Number(store.db.prepare(sql).get(...args)?.n);
    assert.equal(count("SELECT count(*) n FROM media WHERE book=?", id), 0);
    assert.equal(count("SELECT count(*) n FROM revisions WHERE book=?", id), 0);
    assert.equal(
      count("SELECT count(*) n FROM audit WHERE book=?", id),
      1,
      "earlier audit entries stay",
    );
    assert.equal(
      count(
        "SELECT count(*) n FROM audit WHERE book='*' AND detail=?",
        "Spare",
      ),
      1,
    );
    assert.throws(() => store.remove("main"), /last project/);
    // The first project may go while another remains, and stays gone.
    const next = store.create("Next");
    store.remove("main");
    store.close();
    store = openStore(file);
    assert.deepEqual(
      store.books().map((b) => b.id),
      [next],
    );
    assert.equal(store.load(undefined, next)?.project.title, "Next");
    store.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
