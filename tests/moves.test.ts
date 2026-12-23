import assert from "node:assert/strict";
import { test } from "node:test";
import { blank, type Project } from "../shared/model.ts";
import { canMove, moveItem, moveNotice, placeScene } from "../src/moves.ts";
import {
  compareWhen,
  outOfDateOrder,
  placeByDate,
  shiftEvent,
  sortByDate,
  sortEvents,
} from "../src/timeline.ts";
import { sameName } from "../src/entryNames.ts";

const scene = (id: string) => ({
  id,
  title: id.toUpperCase(),
  body: "",
  summary: "",
  html: false,
});
/** One: c1 [a, b], c2 [c]. Two: c3 [d]. */
function story(): Project {
  const chapter = (id: string, ...scenes: string[]) => ({
    id,
    title: id,
    scenes: scenes.map(scene),
  });
  return {
    ...blank(),
    acts: [
      {
        id: "one",
        title: "One",
        chapters: [chapter("c1", "a", "b"), chapter("c2", "c")],
      },
      { id: "two", title: "", chapters: [chapter("c3", "d")] },
    ],
  };
}
const shape = (p: Project) =>
  p.acts
    .map((a) =>
      a.chapters
        .map((c) => c.scenes.map((s) => s.title || "new").join(","))
        .join(" / "),
    )
    .join(" | ");
function after(change: (p: Project) => unknown) {
  const p = story();
  const moved = change(p);
  return (moved ? "" : "same: ") + shape(p);
}

test("a scene goes to the chapter or act it is dropped on", () => {
  assert.equal(
    after((p) => moveItem(p, "a", "c2")),
    "B / C,A | D",
  );
  assert.equal(
    after((p) => moveItem(p, "a", "two")),
    "B / C | D,A",
  );
  assert.equal(
    after((p) => moveItem(p, "d", "b")),
    "A,D,B / C | new",
  );
  assert.equal(
    after((p) => moveItem(p, "a", "c1")),
    "same: A,B / C | D",
  );
  assert.equal(
    after((p) => moveItem(p, "a", "one")),
    "same: A,B / C | D",
  );
});
test("items of one list trade places in either direction", () => {
  assert.equal(
    after((p) => moveItem(p, "a", "b")),
    "B,A / C | D",
  );
  assert.equal(
    after((p) => moveItem(p, "b", "a")),
    "B,A / C | D",
  );
  assert.equal(
    after((p) => moveItem(p, "c1", "c2")),
    "C / A,B | D",
  );
  assert.equal(
    after((p) => moveItem(p, "two", "one")),
    "D | A,B / C",
  );
});
test("a chapter goes to another act, which keeps one of its own", () => {
  assert.equal(
    after((p) => moveItem(p, "c1", "c3")),
    "C | A,B / D",
  );
  assert.equal(
    after((p) => moveItem(p, "c1", "two")),
    "C | D / A,B",
  );
  assert.equal(
    after((p) => moveItem(p, "c3", "one")),
    "A,B / C / D | new",
  );
});
test("drops that make no sense change nothing", () => {
  for (const [from, to] of [
    ["one", "c3"],
    ["one", "d"],
    ["c1", "d"],
    ["a", "a"],
    ["a", "missing"],
    ["missing", "a"],
  ]) {
    assert.equal(
      after((p) => moveItem(p, from, to)),
      "same: A,B / C | D",
    );
    assert.equal(canMove(story(), from, to), false);
  }
});
test("the outline only accepts what a drop would move", () => {
  const ids = ["one", "two", "c1", "c2", "c3", "a", "b", "c", "d"];
  for (const from of ids)
    for (const to of ids)
      assert.equal(
        canMove(story(), from, to),
        moveItem(story(), from, to),
        from + " on " + to,
      );
});
test("a scene on the board lands before a card or at the end", () => {
  assert.equal(
    after((p) => placeScene(p, "a", "c2")),
    "B / C,A | D",
  );
  assert.equal(
    after((p) => placeScene(p, "a", "c2", "c")),
    "B / A,C | D",
  );
  assert.equal(
    after((p) => placeScene(p, "a", "c1")),
    "B,A / C | D",
  );
  assert.equal(
    after((p) => placeScene(p, "b", "c1", "a")),
    "B,A / C | D",
  );
  assert.equal(
    after((p) => placeScene(p, "c", "c1")),
    "A,B,C / new | D",
  );
  // Where it was already.
  for (const [key, chapter, before] of [
    ["b", "c1", ""],
    ["a", "c1", "b"],
    ["a", "c1", "a"],
  ])
    assert.equal(
      after((p) => placeScene(p, key, chapter, before)),
      "same: A,B / C | D",
    );
});
test("the message says where something went", () => {
  assert.equal(moveNotice(story(), "a", "c3"), "Moved “A” to Chapter 3");
  assert.equal(moveNotice(story(), "a", "b"), "Moved “A”");
  assert.equal(moveNotice(story(), "c1", "two"), "Moved “c1” to Act 2");
  assert.equal(moveNotice(story(), "two", "one"), "Moved the untitled act");
});

const event = (id: string, when: string, order?: number) => ({
  id,
  title: id,
  when,
  scene: "",
  body: "",
  ...(order == null ? {} : { order }),
});
const events = (...list: ReturnType<typeof event>[]) => ({
  ...blank(),
  events: list,
});
const ids = (p: Project) =>
  sortEvents(p.events!)
    .map((e) => e.id)
    .join("");

test("an event follows its date after others were moved by hand", () => {
  const p = events(
    event("a", "Day 1"),
    event("b", "Day 2"),
    event("c", "Day 3"),
  );
  shiftEvent(p, "a", 1);
  assert.equal(ids(p), "bac");
  assert.equal(outOfDateOrder(p.events!), true);
  p.events![1].when = "Day 10";
  placeByDate(p, "b");
  assert.equal(ids(p), "acb");
  // A new event has no place yet.
  p.events!.push(event("d", "Day 4"));
  placeByDate(p, "d");
  assert.equal(ids(p), "acdb");
  shiftEvent(p, "b", -1);
  sortByDate(p);
  assert.equal(ids(p), "acdb");
  assert.equal(outOfDateOrder(p.events!), false);
});
test("only dates of one kind can be out of order", () => {
  const placed = (...when: string[]) =>
    outOfDateOrder(
      when.map((when, order) => ({ ...event("e" + order, when), order })),
    );
  // The events of the sample project, as they were written.
  assert.equal(
    placed("Three years ago", "Day 1, dusk", "Day 1, night", "Day 2, dawn"),
    false,
  );
  assert.equal(placed("Day 2", "Three years ago", "Day 1"), true);
  assert.equal(placed("1999-05-02", "Day 3", "1998-01-01"), true);
  assert.equal(placed("Winter", "Autumn", ""), false);
});
test("events that were never moved sort by date alone", () => {
  const p = events(event("a", "Day 10"), event("b", "Day 9"));
  placeByDate(p, "a");
  assert.ok(p.events!.every((e) => e.order == null));
  assert.equal(ids(p), "ba");
  assert.ok(compareWhen("3 May 1890", "1 June 1890") < 0);
});

test("a name already in the Codex is found", () => {
  const entry = (id: string, title: string, ...aliases: string[]) => ({
    id,
    title,
    aliases,
    body: "",
    category: "Characters",
    tags: [],
    always: false,
    manual: false,
  });
  const list = [entry("1", "Mara Vale", "Mara"), entry("2", "North Quay")];
  assert.equal(sameName(list, " mara vale ")?.entry.id, "1");
  assert.equal(sameName(list, "MARA")?.alias, true);
  assert.equal(sameName(list, "Mara Vale", "1"), undefined);
  assert.equal(sameName(list, "  "), undefined);
  assert.equal(sameName(list, "Quay"), undefined);
});
