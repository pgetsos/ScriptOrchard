import { test } from "node:test";
import assert from "node:assert/strict";
import { simulate } from "../shared/simulate.ts";
import { line, choice, freshGame } from "../shared/game.ts";
test("routes respect earned knowledge, consumables, alternate starts and dead ends", () => {
  const g = freshGame(),
    a = line(""),
    b = line(""),
    c = line("");
  g.lines = [a, b, c];
  a.entry = "start";
  g.variables = [
    { id: "key", kind: "Item", title: "Key", initial: 0, character: "" },
    {
      id: "know",
      kind: "Knowledge",
      title: "Code",
      character: "npc",
      initial: 0,
    },
  ];
  a.choices = [
    {
      ...choice(),
      target: b.id,
      effects: [{ variable: "key", op: "add", value: 1 }],
    },
  ];
  b.choices = [
    {
      ...choice(),
      target: c.id,
      conditions: [
        { op: ">", variable: "know", value: 0 },
        { op: ">", variable: "key", value: 0 },
      ],
    },
  ];
  assert.equal(simulate(g).dead, 2);
  a.choices[0].effects.push({ variable: "know", op: "set", value: 1 });
  assert.equal(simulate(g).endings.length, 1);
  assert.equal(simulate(g).dead, 0);
  b.entry = "alternate";
  assert.equal(simulate(g).dead, 1);
  a.choices[0].target = a.id;
  // Adding a key for ever changes nothing after the first one.
  const loop = simulate(g, 6);
  assert.equal(loop.truncated, false);
  assert.ok(loop.dead > 0);
});
