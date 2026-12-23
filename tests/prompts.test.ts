import { test } from "node:test";
import assert from "node:assert/strict";
import { blank, type Entry } from "../shared/model.ts";
import { schema } from "../shared/schema.ts";
import { reconcile } from "../shared/merge.ts";
import { context } from "../server/ai.ts";
import {
  addCategory,
  categoriesOf,
  categoryOrder,
  characterCategory,
  characterTest,
  defaultCategories,
  markCharacters,
  moveCategory,
  removeCategory,
  renameCategory,
} from "../shared/categories.ts";
import {
  defaultPrompts,
  promptBody,
  promptList,
  putBack,
  readPromptLists,
  readPrompts,
} from "../shared/prompts.ts";

const entry = (title: string, category: string): Entry => ({
  id: title,
  title,
  category,
  tags: [],
  aliases: [],
  body: "About " + title,
  always: true,
  manual: false,
});
const titles = (p: Parameters<typeof categoriesOf>[0]) =>
  categoriesOf(p).map((c) => c.title);

test("novelists get prompts for prose, and features keep theirs when a list changes", () => {
  const novel = defaultPrompts.writing.map((p) => p.title);
  assert.ok(novel.includes("Show, don’t tell"));
  assert.ok(!novel.some((t) => /humor|funnier|sarcastic/i.test(t)));
  assert.ok(defaultPrompts.all.some((p) => p.title === "Make funnier"));
  for (const [preset, list] of Object.entries(defaultPrompts)) {
    assert.deepEqual(readPrompts(list), list, preset);
    assert.ok(list.some((p) => p.chat) && list.some((p) => !p.chat), preset);
    // Buttons in the editor and Review ask for these by id.
    for (const id of [
      "Continue at cursor",
      "Summarize scene",
      "Check consistency with lore",
    ])
      assert.ok(
        list.some((p) => p.id === id),
        preset + " " + id,
      );
  }

  const mine = [{ id: "Summarize scene", title: "Recap", body: "One line." }];
  assert.equal(
    promptBody({ writing: mine }, "writing", "Summarize scene"),
    "One line.",
  );
  assert.equal(
    promptBody({ writing: [] }, "writing", "Summarize scene"),
    defaultPrompts.writing.find((p) => p.id === "Summarize scene")!.body,
  );
  assert.deepEqual(promptList({ writing: [] }, "writing"), []);
  assert.equal(promptList({ writing: mine }, "all"), defaultPrompts.all);
});

test("a late Undo in the prompt list keeps what was written since", () => {
  const prompt = (id: string, body = id) => ({ id, title: id, body });
  const [a, b, c] = ["a", "b", "c"].map((x) => prompt(x));
  // Deleted "b", then wrote "c" and changed "a".
  const newer = prompt("a", "newer");
  assert.deepEqual(putBack([a, b], [a], [newer, c]), [newer, b, c]);
  // Went back to the defaults, then changed one that has an own version too.
  const edited = prompt("a", "default, edited");
  const list = putBack([a, b], [prompt("a", "default")], [edited, c]);
  assert.deepEqual(
    list.map((x) => x.body),
    ["a", "b", "default, edited", "c"],
  );
  assert.equal(readPrompts(list).length, 4);
});

test("saved prompts are checked, and damaged ones never block the workspace", () => {
  const good = { id: "a", title: "A", body: "Do it", chat: false, extra: 1 };
  assert.deepEqual(readPrompts([good]), [
    { id: "a", title: "A", body: "Do it" },
  ]);
  const versions = Array.from({ length: 14 }, (_, i) => "v" + i);
  assert.equal(
    readPrompts([{ ...good, history: versions }])[0].history!.at(-1),
    "v13",
  );
  assert.equal(
    readPrompts([{ ...good, history: versions }])[0].history!.length,
    10,
  );
  for (const bad of [
    null,
    {},
    [null],
    [{ ...good, id: "" }],
    [good, good],
    [{ ...good, title: 4 }],
    [{ ...good, body: "x".repeat(8001) }],
    [{ ...good, history: [4] }],
    Array.from({ length: 61 }, (_, i) => ({ ...good, id: "p" + i })),
  ])
    assert.throws(() => readPrompts(bad));
  assert.deepEqual(readPromptLists("{"), {});
  assert.deepEqual(readPromptLists("null"), {});
  assert.deepEqual(readPromptLists('{"novel":[],"writing":[]}'), {
    writing: [],
  });
});

test("categories can be added, renamed, merged, reordered and deleted", () => {
  const p = blank();
  p.entries = [entry("Mara", "Characters"), entry("Pier", "Harbours")];
  p.templates = [
    { id: "t", title: "Sailor", category: "Characters", fields: "", body: "" },
  ];
  assert.deepEqual(titles(p), [...defaultCategories, "Harbours"]);
  assert.equal(p.categories, undefined);

  // Renamed characters still count as characters.
  renameCategory(p, "Characters", "Cast");
  assert.equal(p.entries[0].category, "Cast");
  assert.equal(p.templates[0].category, "Cast");
  assert.ok(characterTest(p)(p.entries[0]));
  assert.ok(!characterTest(p)(p.entries[1]));
  assert.equal(characterCategory(p), "Cast");

  addCategory(p, "Magic");
  addCategory(p, "Magic");
  moveCategory(p, "Magic", -1);
  moveCategory(p, "Cast", -1);
  assert.deepEqual(titles(p).slice(-2), ["Magic", "Harbours"]);
  assert.equal(titles(p)[0], "Cast");
  assert.ok(categoryOrder(p)("Magic", "Harbours") < 0);
  assert.ok(categoryOrder(p)("Unlisted", "Cast") > 0);

  renameCategory(p, "Harbours", "Locations");
  assert.equal(p.entries[1].category, "Locations");
  assert.equal(titles(p).filter((c) => c === "Locations").length, 1);

  removeCategory(p, "Lore");
  removeCategory(p, "Locations", "Magic");
  assert.equal(p.entries[1].category, "Magic");
  assert.ok(!titles(p).includes("Locations") && !titles(p).includes("Lore"));

  markCharacters(p, "Magic", true);
  assert.ok(characterTest(p)(p.entries[1]));
  const ids = p.categories!.map((c) => c.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.deepEqual(schema.parse(p).categories, p.categories);
});

test("two writers can change categories at the same time", () => {
  const base = blank();
  base.entries = [entry("Mara", "Characters"), entry("Pier", "Harbours")];
  const one = structuredClone(base),
    two = structuredClone(base);
  addCategory(one, "Magic");
  renameCategory(two, "Lore", "History");
  addCategory(two, "Magic");
  const merged = reconcile(base, one, two);
  const names = titles(merged);
  assert.ok(names.includes("History") && !names.includes("Lore"));
  for (const name of ["Magic", "Harbours"])
    assert.equal(names.filter((c) => c === name).length, 1, name);
  moveCategory(merged, "Magic", -1);
  const ids = merged.categories!.map((c) => c.id);
  assert.equal(new Set(ids).size, ids.length);
});

test("the assistant treats a renamed character category as characters", () => {
  const p = blank();
  p.entries = [entry("Mara", "Characters"), entry("Pier", "Locations")];
  renameCategory(p, "Characters", "Cast");
  const ask = (characters: boolean, lore: boolean) =>
    context(p, {
      rev: 1,
      scene: p.acts[0].chapters[0].scenes[0].id,
      chat: "",
      model: "m",
      prompt: "Go",
      scope: "Scene",
      extra: [],
      auto: true,
      characters,
      lore,
    }).sources;
  assert.deepEqual(ask(true, false), ["Mara"]);
  assert.deepEqual(ask(false, true), ["Pier"]);
});
