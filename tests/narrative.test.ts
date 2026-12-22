import { test } from "node:test";
import assert from "node:assert/strict";
import { line, choice, freshGame } from "../shared/game.ts";
import { gameSchema } from "../shared/schema.ts";
import { replay, narrativeReport } from "../shared/narrative.ts";
import { applyPlan, proposal } from "../shared/staging.ts";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

function example() {
  const a = line("s"),
    b = line("s"),
    c = choice();
  a.text = "Hello";
  b.text = "Yes";
  a.entry = "start";
  a.choices = [c];
  c.target = b.id;
  c.effects = [{ variable: "x", op: "add", value: 1 }];
  b.requirements = [{ variable: "x", op: ">", value: 0 }];
  const scenario = {
    id: "test",
    title: "Reach the door",
    start: a.id,
    path: [c.id],
    expected: b.id,
  };
  const g = {
    ...freshGame(),
    lines: [a, b],
    variables: [
      { id: "x", title: "Keys", kind: "Number", initial: 0, character: "" },
    ],
    scenarios: [scenario],
  };
  return { g, a, b, c, scenario };
}
test("Replay uses effects, reports exact failures and retains stable choice identity", () => {
  const { g, a, b, c, scenario } = example();
  assert.equal(narrativeReport(gameSchema.parse(g)).passed, true);
  assert.equal(replay(g, scenario).state.values.x, 1);
  c.text = "Renamed";
  assert.ok(replay(g, { ...scenario, expected: "" }).passed);
  assert.match(replay(g, { ...scenario, start: "gone" }).error, /Missing/);
  assert.match(replay(g, { ...scenario, expected: "gone" }).error, /Missing/);
  assert.match(replay(g, { ...scenario, path: ["gone"] }).error, /choice/);
  assert.match(replay(g, { ...scenario, start: b.id }).error, /requirements/);
  c.effects = [];
  assert.equal(replay(g, scenario).step, 1);
  assert.match(replay(g, scenario).error, /Destination/);
  c.target = "absent";
  assert.match(replay(g, scenario).error, /Missing destination/);
  c.target = a.id;
  assert.equal(narrativeReport(g).routes.dead, 1);
  assert.ok(narrativeReport(g).graph.some((x) => x.startsWith("Loop")));
});
test("Search distinguishes blocked terminal starts and bounded coverage", () => {
  const { g, b } = example();
  const report = narrativeReport(g, undefined, 1);
  assert.ok(report.partial);
  assert.equal(report.passed, false);
  // The first conversation gives the key this start needs.
  b.entry = "gated";
  assert.deepEqual(narrativeReport(g).references, []);
  assert.equal(narrativeReport(g).passed, true);
  b.requirements = [{ variable: "x", op: ">", value: 4 }];
  g.lines.push({ ...line("s"), id: "end", text: "End" });
  g.lines[0].choices[0].target = "end";
  g.lines[0].choices[0].effects[0].op = "set";
  const blocked = narrativeReport(g);
  assert.deepEqual(blocked.references, ["Blocked start · " + b.id]);
  assert.equal(blocked.passed, false);
  g.lines.pop();
  b.translations.fr = "Oui";
  assert.equal(narrativeReport(g).production[1].pending, 2);
});
test("Staging proposals are bounded, append only and reject stale edits", () => {
  const l = line("s");
  l.emotion = "Sad";
  l.sequence = [{ id: "a", kind: "Action", value: "Turn", at: 3 }];
  const cue = { kind: "Camera", at: 0, value: "Wide" };
  const suggest = (c: object) =>
    proposal(JSON.stringify({ emotion: "Happy", cues: [c] }), l);
  for (const invalid of [
    { ...cue, kind: "Event" },
    { ...cue, at: 600 },
    { ...cue, at: -1 },
    { ...cue, extra: "x" },
    { ...cue, kind: "Pause", value: "601" },
  ])
    assert.throws(() => suggest(invalid));
  assert.throws(() => proposal("malformed", l));
  const draft = suggest(cue);
  assert.equal(l.sequence.length, 1);
  const result = applyPlan(l, draft);
  assert.equal(result.emotion, "Sad");
  assert.equal(result.sequence[1].id, "a");
  assert.equal(result.sequence.length, 2);
  l.text = "Changed";
  assert.throws(() => applyPlan(l, draft), /changed/);
});
test("CLI separates invalid input, failures and successful replay", () => {
  const dir = mkdtempSync(join(tmpdir(), "route-test-")),
    file = join(dir, "game.json");
  try {
    const { g, c } = example();
    const args = ["test-narrative.mjs", file];
    const save = () =>
      writeFileSync(file, JSON.stringify({ ...g, version: 1 }));
    save();
    assert.ok(
      JSON.parse(execFileSync(process.execPath, args, { encoding: "utf8" }))
        .passed,
    );
    c.target = "missing";
    save();
    assert.equal(spawnSync(process.execPath, args).status, 1);
    writeFileSync(file, "{}");
    assert.equal(spawnSync(process.execPath, args).status, 2);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
