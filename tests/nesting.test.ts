import { test } from "node:test";
import assert from "node:assert/strict";
import type { Entry } from "../shared/model.ts";
import { nesting, wouldLoop } from "../src/links.ts";

const entry = (id: string, category: string, parent?: string) =>
  ({ id, title: id, category, parent, aliases: [] }) as unknown as Entry;
const drawn = (entries: Entry[]) =>
  nesting(entries).rows.map((r) => "-".repeat(r.depth) + r.entry.id);

test("places are listed below what holds them, by name", () => {
  const entries = [
    entry("tavern", "Locations", "town"),
    entry("Mara", "Characters"),
    entry("town", "Locations", "realm"),
    entry("bridge", "Locations", "town"),
    entry("realm", "Locations"),
    entry("abbey", "Locations"),
    entry("guard", "Characters", "town"),
    entry("lost", "Objects", "no such entry"),
  ];
  assert.deepEqual(drawn(entries), [
    "abbey",
    "realm",
    "-town",
    "--bridge",
    "--guard",
    "--tavern",
  ]);
  assert.deepEqual(
    nesting(entries).places.map((e) => e.id),
    ["abbey", "bridge", "guard", "realm", "tavern", "town"],
  );
});

test("nothing can go inside itself or what it holds", () => {
  const entries = [
    entry("a", "Locations"),
    entry("b", "Locations", "a"),
    entry("c", "Locations", "b"),
    entry("d", "Locations"),
  ];
  const { within } = nesting(entries);
  assert.deepEqual([...within("a")].sort(), ["a", "b", "c"]);
  assert.deepEqual([...within("c")], ["c"]);
  const p = { entries } as Parameters<typeof wouldLoop>[0];
  for (const child of entries)
    for (const parent of entries)
      assert.equal(
        within(child.id).has(parent.id),
        wouldLoop(p, child.id, parent.id),
        child.id + " inside " + parent.id,
      );
});

test("places that hold each other stay in the list, and long chains fit", () => {
  // Someone has to see them to take them apart.
  assert.deepEqual(
    nesting([
      entry("a", "Places", "b"),
      entry("b", "Places", "a"),
      entry("c", "Places", "b"),
      entry("d", "Places"),
    ]).rows.map((r) => r.entry.id + r.depth),
    ["d0", "a0", "b1", "c2"],
  );
  const chain = Array.from({ length: 20_000 }, (_, i) =>
    entry("n" + i, "Places", i ? "n" + (i - 1) : undefined),
  );
  const { rows, within } = nesting(chain);
  assert.equal(rows.at(-1)?.depth, 19_999);
  assert.equal(within("n0").size, 20_000);
});
