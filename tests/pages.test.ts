import { test } from "node:test";
import assert from "node:assert/strict";
import { readerProject, sentToReaders } from "../shared/reader.ts";
import {
  boardViews,
  gameTabs,
  instead,
  offers,
  sections,
  shows,
  worldTabs,
} from "../src/pages.ts";
import { fullProject } from "./readerProject.ts";

const reader = { user: { role: "viewer" } },
  editor = { user: { role: "editor" } };
const places = [
  ...sections.map((page) => [page]),
  ...boardViews.map((tab) => ["Board", tab]),
  ...worldTabs.map((tab) => ["World", tab]),
  ...gameTabs.map((tab) => ["Game", tab]),
  ["Codex", "templates"],
  ["Codex", "categories"],
] as [string, string?][];

/** Everything a project holds at "acts.chapters.scenes.threads". */
const at = (value: unknown, path: string): unknown[] =>
  path.split(".").reduce<unknown[]>(
    (found, name) =>
      found.flatMap((x) => {
        const o = (x ?? {}) as Record<string, any>;
        // Recorded takes are kept by language, not in a list.
        const holders = name in o ? [o] : Object.values(o);
        return holders.flatMap((h) => h?.[name] ?? []);
      }),
    [value],
  );

test("every page says which fields it shows", () => {
  assert.deepEqual(
    places.map((p) => p.join("/")).filter((name) => !shows[name]?.length),
    [],
  );
});

test("what counts as sent is what a reader's copy holds", () => {
  const full = fullProject(),
    copy = readerProject(full);
  for (const path of new Set(Object.values(shows).flat())) {
    assert.ok(at(full, path).length, "the test project has " + path);
    assert.equal(sentToReaders(path), at(copy, path).length > 0, path);
  }
  assert.throws(() => sentToReaders("acts.chapter.scenes"), /Unknown field/);
});

test("readers are offered pages with something on them, writers all", () => {
  const missing = places
    .filter(([page, tab]) => !offers(reader, page, tab))
    .map((p) => p.join("/"));
  assert.deepEqual(missing, [
    "Snippets",
    "Chats",
    "Workshop",
    "Board/Pacing",
    "Board/Threads",
    "Game/Readiness",
    "Game/Production",
    "Codex/templates",
  ]);
  assert.ok(places.every(([page, tab]) => offers(editor, page, tab)));
});

test("an address without anything on it leads to a page that has", () => {
  const go = (page: string, sub?: string, item?: string) =>
    instead(reader, { book: "b", page, sub, item });
  assert.deepEqual(go("Chats"), { book: "b", page: "Manuscript" });
  assert.deepEqual(go("Board", "Threads"), {
    book: "b",
    page: "Board",
    sub: "Chapters",
  });
  assert.equal(go("Game", "Production")?.sub, "Dialogue");
  assert.deepEqual(go("Codex", undefined, "templates"), {
    book: "b",
    page: "Codex",
    sub: undefined,
  });
  assert.equal(go("Codex", undefined, "some-entry"), undefined);
  assert.equal(go("World", "Maps"), undefined);
  assert.equal(go("Settings", "Account"), undefined);
  assert.equal(instead(editor, { page: "Chats" }), undefined);
});
