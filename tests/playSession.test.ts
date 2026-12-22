import { test } from "node:test";
import assert from "node:assert/strict";
import { freshGame, line, choice } from "../shared/game.ts";
import { replay } from "../shared/narrative.ts";
import {
  beginSession,
  changesSince,
  coveragePath,
  followChoice,
  rewind,
  stepSession,
} from "../src/playSession.ts";

function fixture() {
  const game = freshGame();
  game.variables.push({
    id: "keys",
    initial: 0,
    title: "Keys",
    kind: "Item",
    character: "",
  });
  game.quests.push({
    id: "find",
    title: "Arrival",
    dependencies: [],
    requirements: "",
    objectives: "",
    rewards: "",
    conditions: [],
    effects: [],
  });
  const first = line("station"),
    last = line("platform");
  const walk = choice();
  walk.text = "Look up";
  walk.target = last.id;
  walk.effects.push({ variable: "keys", op: "add", value: 1 });
  walk.quest = "find";
  const locked = choice();
  locked.conditions.push({ variable: "keys", op: ">", value: 3 });
  first.choices = [walk, locked];
  game.lines = [first, last];
  return { game, first, last, walk, locked };
}

test("play session follows stable IDs, tracks deltas and rewinds without changing game state", () => {
  const { game, first, last, walk } = fixture();
  const original = structuredClone(game);
  const a = beginSession(game, first.id),
    b = followChoice(game, a, walk);
  assert.deepEqual(changesSince(game, b), [
    "Keys · 0 → 1",
    "Arrival · Open → Complete",
  ]);
  assert.deepEqual(b.path, [first.id, last.id]);
  assert.deepEqual(coveragePath(b), [first.id, walk.id, last.id]);
  assert.deepEqual(rewind(b), a);
  assert.deepEqual(game, original);
  last.text = "Edited without moving the playhead";
  assert.equal(b.state.at, last.id);
  const scenario = {
    id: "test",
    title: "Take train",
    start: b.first,
    path: b.choices,
    expected: last.id,
  };
  assert.ok(replay(game, scenario).passed);
  first.choices = [];
  assert.equal(replay(game, scenario).step, 1);
  assert.throws(() => followChoice(game, a, walk), /reply changed/);
});

test("debug overrides do not leak into tests and explicit endings retain the last real line", () => {
  const { game, first, locked } = fixture();
  const a = beginSession(game, first.id);
  assert.throws(() => followChoice(game, a, locked), /Unavailable/);
  const b = stepSession(a, { ...a.state, values: { keys: 4 } }, "Keys → 4");
  const c = followChoice(game, b, locked);
  assert.equal(c.state.at, "");
  assert.deepEqual(c.path, [first.id]);
  assert.deepEqual(coveragePath(c), [first.id, locked.id]);
  const result = replay(game, {
    id: "test",
    title: "Locked",
    start: c.first,
    path: c.choices,
    expected: "",
  });
  assert.match(result.error, /Keys needs/);
  assert.deepEqual(rewind(c), b);
  assert.deepEqual(rewind(c, 0), a);
  assert.equal(game.variables[0].initial, 0);
});
