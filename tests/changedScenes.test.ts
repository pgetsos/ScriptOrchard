import { test } from "node:test";
import assert from "node:assert/strict";
import { changedWork, scenesNow, waitFor } from "../src/changedScenes.ts";

type Rows = Parameters<typeof changedWork>[0];
/** Chapters of scenes, given as text or as finished text with a "!". */
const book = (...chapters: string[][]) =>
  chapters.flatMap((texts, c) => {
    const scenes = texts.map((text, i) => ({
      id: c + "." + i,
      title: "Scene",
      body: text && "<p>" + text + "</p>",
      status: text.endsWith("!") ? "Complete" : "Draft",
    }));
    const chapter = { id: "c" + c, title: "Chapter", scenes };
    return scenes.map((scene, si) => ({ scene, si, chapter, n: c + 1 }));
  }) as unknown as Rows;

test("only changed scenes with text go to the team", () => {
  const before = book(["One", "Two"], ["Three"]);
  assert.deepEqual(changedWork(before, scenesNow(before)).work, []);
  const { work, now } = changedWork(
    book(["One", "Second"], [""]),
    scenesNow(before),
  );
  assert.deepEqual(
    work.map((w) => w.key),
    ["facts:0.1"],
  );
  assert.equal(now.get("0.1"), "<p>Second</p>|Draft");
  // Until a request succeeds, the same scenes come up again.
  assert.equal(
    changedWork(book(["One", "Second"], [""]), scenesNow(before)).work.length,
    1,
  );
  assert.deepEqual(changedWork(book(["One", "Second"], [""]), now).work, []);
});

test("a chapter is summarized once, when all its scenes are complete", () => {
  const sent = scenesNow(book(["One", "Two"]));
  const keys = (rows: Rows) => changedWork(rows, sent).work.map((w) => w.key);
  assert.deepEqual(keys(book(["One!", "Two"])), ["facts:0.0"]);
  assert.deepEqual(keys(book(["One!", "Two!"])), [
    "facts:0.0",
    "summary:c0",
    "facts:0.1",
  ]);
});

test("failures space out the attempts, up to ten minutes", () => {
  assert.deepEqual(
    [0, 1, 2, 5, 6, 500].map(waitFor),
    [12_000, 24_000, 48_000, 384_000, 600_000, 600_000],
  );
});
