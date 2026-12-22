import { test } from "node:test";
import assert from "node:assert/strict";
import {
  advance,
  choice,
  freshGame,
  holds,
  line,
  meets,
  start,
} from "../shared/game.ts";
import { simulate } from "../shared/simulate.ts";

test("Decimals add up the way a writer expects", () => {
  const g = freshGame();
  g.variables = [
    { id: "x", title: "Trust", kind: "Number", character: "", initial: 0.1 },
  ];
  const [a, b, c] = ["a", "b", "c"].map((id) => ({ ...line(""), id }));
  g.lines = [a, b, c];
  a.choices = [
    {
      ...choice(),
      target: "b",
      effects: [{ variable: "x", op: "add", value: 0.2 }],
    },
  ];
  b.choices = [
    {
      ...choice(),
      target: "c",
      conditions: [{ variable: "x", op: "=", value: 0.3 }],
    },
  ];
  const next = advance(g, start(g), a.choices[0]);
  assert.equal(next.values.x, 0.3);
  assert.equal(simulate(g).dead, 0);
  // Values that games saved before keep their rounding error.
  const old = { values: { x: 0.1 + 0.2 } };
  const says = (op: Parameters<typeof holds>[1]) =>
    meets(old, [{ variable: "x", op, value: 0.3 }]);
  assert.deepEqual((["=", "<=", ">=", "!=", "<", ">"] as const).map(says), [
    true,
    true,
    true,
    false,
    false,
    false,
  ]);
});
test("Close but different numbers stay different", () => {
  assert.ok(holds(1_000_000, "<", 1_000_001));
  assert.ok(holds(0.001, ">", 0.0009));
  assert.ok(!holds(1e-6, "=", 0));
  assert.ok(holds(1e15, "!=", 1e15 + 1e5));
});
