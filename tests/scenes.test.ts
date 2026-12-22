import test from "node:test";
import assert from "node:assert/strict";
import { blank, newScene, outline, type Entry } from "../shared/model.ts";
import { schema } from "../shared/schema.ts";
import { freshGame, line, choice } from "../shared/game.ts";
import {
  addDependency,
  blockedDependencies,
  linesByScene,
  measures,
  moveBeat,
  payoffStatus,
  scenePlace,
  speakerMatches,
  threadNames,
} from "../src/scenes.ts";

test("scene dependency rules reject cycles without breaking old books or trash restore", () => {
  const p = blank();
  assert.ok(schema.safeParse(p).success);
  const a = outline(p)[0].scene;
  const b = newScene(),
    c = newScene();
  p.acts[0].chapters[0].scenes.push(b, c);
  assert.ok(addDependency(p, b.id, a.id));
  assert.ok(addDependency(p, c.id, b.id));
  assert.equal(addDependency(p, b.id, a.id), false);
  assert.equal(addDependency(p, a.id, c.id), false);
  assert.equal(addDependency(p, b.id, b.id), false);
  assert.equal(blockedDependencies([a, b, c], a.id).has(c.id), true);
  assert.ok(schema.safeParse(p).success);
  a.dependsOn = [c.id];
  assert.equal(schema.safeParse(p).success, false);
  a.dependsOn = ["missing-scene"];
  assert.ok(schema.safeParse(p).success);
});

test("reordering scene beats preserves blank lines and Unicode", () => {
  const beats = "雪\r\n\r\nTest\r\n😀";
  assert.equal(moveBeat(beats, 3, 0), "😀\r\n雪\r\n\r\nTest");
  assert.equal(moveBeat(beats, 0, 9), beats);
});

test("goal deadlines follow manuscript order and the active scene", () => {
  const pos = (key: string) => ["one", "two", "three", "four"].indexOf(key);
  const promise = {
    title: "Discovery",
    id: "id",
    setup: "one",
    payoff: "",
    due: "three",
  };
  assert.equal(payoffStatus(promise, pos, 1)[0], "Unresolved");
  assert.equal(payoffStatus(promise, pos, 2)[0], "Due here");
  assert.equal(payoffStatus(promise, pos, 3)[0], "Overdue");
  promise.payoff = "four";
  assert.equal(payoffStatus(promise, pos, 3)[0], "Paid off late");
  promise.payoff = "three";
  assert.equal(payoffStatus(promise, pos, 3)[0], "Paid off");
});

test("linked entries take priority over aliases and free-text places", () => {
  const p = blank();
  const e: Entry = {
    id: "e",
    title: "Ava",
    category: "Characters",
    aliases: ["Pilot"],
    tags: [],
    body: "",
    always: false,
    manual: false,
  };
  p.entries.push(e);
  const s = outline(p)[0].scene;
  const l = line(s.id);
  l.speaker = "PILOT";
  assert.equal(speakerMatches(l, e), true);
  l.character = "someone-else";
  assert.equal(speakerMatches(l, e), false);
  l.character = e.id;
  s.location = "Ava";
  assert.equal(scenePlace(p, s), e);
  s.location = e.id;
  e.title = "New name";
  assert.equal(scenePlace(p, s), e);
  assert.equal(speakerMatches(l, e), true);
  assert.deepEqual(threadNames("One, Two\nThree"), ["One", "Two", "Three"]);
});

test("pacing uses scene-local dialogue, branching turns and text length", () => {
  const p = blank();
  const s = outline(p)[0].scene;
  s.body = "<p>After the storm</p>";
  s.html = true;
  const a = line(s.id);
  a.text = "Hello";
  a.choices = [choice(), choice()];
  p.game = { ...freshGame(), lines: [a, line("another")] };
  assert.deepEqual(measures(s, linesByScene(p).get(s.id)!), {
    words: 3,
    seconds: 1,
    branches: 1,
  });
  p.relationshipHistory = [
    {
      id: "1",
      scene: s.id,
      links: [
        {
          key: "c:1",
          id: "1",
          source: "left",
          target: "right",
          kind: "Alliance",
          note: "fragile",
          store: "connection",
        },
      ],
    },
  ];
  assert.deepEqual(schema.parse(p).relationshipHistory, p.relationshipHistory);
  p.relationshipHistory.push({ ...p.relationshipHistory[0], id: "2" });
  assert.equal(schema.safeParse(p).success, false);
});
