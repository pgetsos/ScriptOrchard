import { test } from "node:test";
import assert from "node:assert/strict";
import { blank, newScene, type Project } from "../shared/model.ts";
import { findScene, writeScene } from "../src/sceneText.ts";

const page = (...text: string[]) => text.map((t) => `<p>${t}</p>`).join("");
function book(body: string): Project {
  const p = blank();
  p.acts[0]!.chapters[0]!.scenes = [
    { ...newScene(), id: "one", html: true, body },
    { ...newScene(), id: "two", html: true, body: page("Untouched.") },
  ];
  return p;
}
const open = (x: { body: string }) => x.body;
const start = page("The tide turned.", "Anna slept.", "Morning came.");

test("typing goes into the scene as it is", () => {
  const p = book(start),
    html = page("The tide turned again.", "Anna slept.", "Morning came.");
  const fits = writeScene(p, "one", {
    from: start,
    fromHtml: () => assert.fail("not needed"),
    html,
    open,
  });
  assert.equal(fits, true);
  assert.equal(findScene(p, "one")!.body, html);
  assert.equal(findScene(p, "two")!.body, page("Untouched."));
});

test("a change that arrived in the meantime stays", () => {
  const p = book(page("The tide turned.", "Anna slept.", "Morning came late."));
  const fits = writeScene(p, "one", {
    from: start,
    fromHtml: () => start,
    html: page("The storm turned.", "Anna slept.", "Morning came."),
    open,
  });
  assert.equal(fits, true);
  assert.equal(
    findScene(p, "one")!.body,
    page("The storm turned.", "Anna slept.", "Morning came late."),
  );
  assert.equal(findScene(p, "one")!.drafts, undefined);
});

test("two versions of the same words are both kept", () => {
  const theirs = page("The tide turned.", "Bo slept.", "Morning came."),
    mine = page("The tide turned.", "Eve slept.", "Morning came.");
  const p = book(theirs);
  // Typing copies only the scene, so its lists still belong to the old project.
  const earlier = [{ id: "d", title: "Old", body: "Old.", html: false }];
  findScene(p, "one")!.drafts = earlier;
  const fits = writeScene(p, "one", {
    from: start,
    fromHtml: () => start,
    html: mine,
    open,
  });
  assert.equal(fits, false);
  const scene = findScene(p, "one")!;
  assert.equal(scene.body, mine);
  assert.deepEqual(
    scene.drafts!.map((d) => [d.body, d.html]),
    [
      ["Old.", false],
      [theirs, true],
    ],
  );
  assert.equal(earlier.length, 1);
});

test("a scene that was removed is no error", () => {
  const p = book(start);
  assert.equal(
    writeScene(p, "gone", { from: "", fromHtml: () => "", html: "x", open }),
    true,
  );
});
