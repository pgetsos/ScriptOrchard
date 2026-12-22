import test from "node:test";
import assert from "node:assert/strict";
import { apply, copy, diff, digest, same, share } from "../shared/patch.ts";
import { freeze, outsize, schema, stored } from "../shared/schema.ts";
import { blank, newScene, outline, type Project } from "../shared/model.ts";
import { line } from "../shared/game.ts";
import { randomEdit, random, sampleBook } from "./random.ts";

const json = <T>(value: T): T => JSON.parse(JSON.stringify(value));

test("a patch turns any project into any later version and changes neither", () => {
  const r = random(11);
  let project = sampleBook(r);
  for (let i = 0; i < 150; i++) {
    const next = copy(project);
    for (let n = 1 + r.below(4); n; n--) randomEdit(next, r);
    const before = json(project);
    freeze(project);
    const ops = json(diff(project, next));
    freeze(ops);
    const result = apply(project, ops);
    assert.deepEqual(json(result), json(next));
    assert.ok(same(result, next));
    assert.deepEqual(json(project), before);
    assert.equal(digest(result), digest(json(next)));
    // Sharing gives the same version with the unchanged parts of the old one.
    const shared = share(project, next);
    assert.deepEqual(json(shared), json(next));
    assert.equal(share(project, copy(project)), project);
    for (const old of outline(project))
      for (const now of outline(shared))
        if (
          old.chapter.id === now.chapter.id &&
          old.scene.id === now.scene.id &&
          same(old.scene, now.scene)
        )
          assert.equal(old.scene, now.scene);
    project = result;
  }
});

test("moving an act sends its new order and not its text", () => {
  const a = blank();
  a.acts = Array.from({ length: 4 }, () => ({
    ...blank().acts[0],
    chapters: [
      {
        ...blank().acts[0].chapters[0],
        scenes: [{ ...newScene(), body: "Long text. ".repeat(500) }],
      },
    ],
  }));
  const b = copy(a);
  b.acts.reverse();
  outline(b)[0].scene.title = "Opening";
  const ops = diff(a, b);
  assert.ok(JSON.stringify(ops).length < 1000);
  assert.deepEqual(apply(a, ops), b);
});

test("a patch can't repeat items, rename them or repeat work without end", () => {
  const p = blank();
  p.entries.push({
    id: "e",
    title: "Nell",
    category: "Characters",
    tags: [],
    aliases: [],
    body: "x".repeat(20000),
    always: false,
    manual: false,
  });
  const bad = (ops: unknown) =>
    assert.throws(() => apply(p, ops), /Invalid patch/);
  // A few bytes for each copy of a long item used to make a huge project.
  bad([{ p: ["entries"], ids: Array(5000).fill("e"), items: {} }]);
  bad([{ p: ["entries"], ids: ["f"], items: { f: p.entries[0] } }]);
  bad([{ p: ["entries"], ids: [{}], items: {} }]);
  bad([{ p: ["entries"], ids: ["x"], items: { x: "text" } }]);
  bad([{ p: ["entries", "length"], v: 0 }]);
  bad([{ p: ["constructor", "prototype", "x"], v: 1 }]);
  bad([{ p: ["toString", "x"], v: 1 }]);
  bad(Array(200001).fill({ p: ["title"], v: "" }));
  const many = blank();
  many.snippets = Array.from({ length: 2000 }, (_, i) => ({
    id: "s" + i,
    title: "",
    body: "",
    pinned: false,
    date: "",
  }));
  const order = many.snippets.map((s) => s.id);
  assert.throws(
    () =>
      apply(many, Array(1000).fill({ p: ["snippets"], ids: order, items: {} })),
    /Invalid patch/,
  );
  assert.equal(p.entries.length, 1);
});

test("an unchanged part of a stored project is not checked again", () => {
  const p = freeze(stored.parse(sampleBook(random(3))));
  const next = apply(p, [{ p: ["title"], v: "New" }]);
  const parsed = schema.parse(next);
  assert.equal(parsed.acts[0], p.acts[0]);
  assert.equal(parsed.game, p.game);
  // Everything that changed is, wherever it is.
  const wrong = (path: (string | number)[], v: unknown) =>
    assert.equal(schema.safeParse(apply(p, [{ p: path, v }])).success, false);
  wrong(["acts", 0, "chapters", 0, "scenes", 0, "body"], 5);
  wrong(["acts", 0, "chapters", 0, "scenes"], []);
  wrong(["entries", 0, "aliases"], "Nell");
  wrong(["game", "lines", 0, "choices"], [{}]);
  wrong(["game", "lines", 0, "id"], p.game!.lines[1].id);
  wrong(["entries", 0, "id"], p.entries[1].id);
  // A checked item is no longer trusted once it was changed.
  const loose = stored.parse(copy(p));
  outline(loose)[0].scene.body = 5 as unknown as string;
  assert.equal(schema.safeParse(loose).success, false);
});

test("limits stop absurd sizes and no real book reaches them", () => {
  const p = blank();
  p.title = "x".repeat(30000);
  assert.equal(outsize(p), "title");
  assert.equal(schema.safeParse(p).success, false);
  // A database that already holds one still opens.
  assert.ok(stored.safeParse(p).success);
  const book = blank();
  // One and a half million words in one scene, 20,000 lines of dialogue.
  outline(book)[0].scene.body = "<p>" + "words ".repeat(1_500_000) + "</p>";
  const game: NonNullable<Project["game"]> = {
    variables: [],
    quests: [],
    lines: Array.from({ length: 20000 }, () => line("s")),
  };
  book.game = game;
  assert.ok(schema.safeParse(book).success);
  const long = blank();
  long.dictionary = Array(200001).fill("a");
  assert.equal(schema.safeParse(long).success, false);
});
