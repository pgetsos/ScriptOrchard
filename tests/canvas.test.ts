import { test } from "node:test";
import assert from "node:assert/strict";
import { freshGame, line, choice } from "../shared/game.ts";
import { gameSchema } from "../shared/schema.ts";
import {
  CARD,
  connectTo,
  duplicateLines,
  foldedIds,
  layout,
  shift,
  trace,
  walk,
  type Item,
} from "../src/chart.ts";

function fixture() {
  const game = freshGame();
  game.lines = ["A", "B", "C", "D", "E", "F"].map((id) => ({
    ...line("scene"),
    id,
    speaker: id,
  }));
  for (const [source, dest] of [
    [0, 1],
    [0, 2],
    [1, 3],
    [2, 3],
    [3, 4],
    [4, 3],
  ])
    game.lines[source].choices.push({
      ...choice(),
      target: game.lines[dest].id,
    });
  const cards: Item[] = game.lines.map((l) => ({
    id: l.id,
    links: l.choices,
    label: l.speaker,
    sub: l.text,
  }));
  return { game, cards };
}

test("folding never hides joins still reached by another route or corrupts a cycle", () => {
  const { cards } = fixture();
  const { parents, children } = trace(cards);
  assert.deepEqual([...walk(children, ["D"])].sort(), ["D", "E"]);
  assert.deepEqual([...walk(parents, ["D"])].sort(), ["A", "B", "C", "D", "E"]);
  assert.deepEqual([...foldedIds(cards, ["A"], new Set(["B"]))], []);
  assert.deepEqual([...foldedIds(cards, ["A"], new Set(["D"]))], ["E"]);
  assert.deepEqual([...foldedIds(cards, ["A"], new Set(["A"]))].sort(), [
    "B",
    "C",
    "D",
    "E",
  ]);
});

test("connections use choice IDs, support intentional loops and reject stale drops", () => {
  const { game } = fixture();
  const link = { from: "A", choice: game.lines[0].choices[0].id };
  assert.ok(connectTo(game, link, "A"));
  assert.equal(connectTo(game, link, "gone"), false);
  assert.equal(game.lines[0].choices[0].target, "A");
  assert.ok(connectTo(game, link, ""));
  assert.equal(game.lines[0].choices[0].target, "");
});

test("automatic layout protects manual pins and grouped movement preserves spacing", () => {
  const { cards } = fixture();
  const initial = layout(cards, ["A"]);
  cards[1].position = { x: initial[0].x, y: initial[0].y };
  const moved = layout(cards, ["A"]);
  assert.equal(moved[1].x, initial[0].x);
  assert.equal(moved[1].y, initial[0].y);
  assert.ok(moved[0].y >= moved[1].y + moved[1].h);
  const positions = shift(initial.slice(0, 2), -10000, 27);
  assert.equal(positions.get("A")!.x, 0);
  assert.ok(positions.get("B")!.x >= CARD);
  assert.equal(positions.get("B")!.y, initial[1].y + 27);
  delete cards[1].position;
  assert.deepEqual(layout(cards, ["A"]), initial);
});

test("duplicate only rebinds internal links and never copies runtime keys or recording payloads", () => {
  const { game, cards } = fixture();
  Object.assign(game.lines[0], {
    entry: "intro",
    trigger: "arrival",
    recording: "Scheduled",
    sequence: [{ id: "old", at: 0, kind: "Camera", value: "Pan" }],
  });
  const snapped = structuredClone(game.lines);
  const ids = duplicateLines(game, layout(cards, ["A"]).slice(0, 2));
  assert.equal(ids.length, 2);
  assert.deepEqual(game.lines.slice(0, 6), snapped);
  const copy = game.lines[6];
  assert.ok(!copy.entry && !copy.trigger && !copy.recording);
  assert.equal(copy.choices[0].target, ids[1]);
  assert.equal(copy.choices[1].target, "C");
  assert.notEqual(copy.sequence![0].id, "old");
  assert.notEqual(copy.choices[0].id, snapped[0].choices[0].id);
  assert.ok(gameSchema.safeParse(game).success);
});
