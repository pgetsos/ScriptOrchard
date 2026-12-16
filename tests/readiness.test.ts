import test from "node:test";
import assert from "node:assert/strict";
import { blank, outline } from "../server/model.ts";
import { line, freshGame, choice } from "../server/game.ts";
import { saveTake, approve } from "../server/production.ts";
import { conversation } from "../server/storyboard.ts";
import { readiness } from "../server/readiness.ts";

function readyProject() {
  const p = blank(),
    g = freshGame();
  p.game = g;
  const l = line(outline(p)[0].scene.id);
  l.text = "Last train";
  l.speaker = "Nell";
  l.entry = "platform";
  l.choices = [{ ...choice(), text: "Leave", target: "" }];
  saveTake(l, "", { audio: "sample", status: "Recorded" });
  g.lines.push(l);
  g.scenarios = [
    {
      id: "walk",
      title: "Walk away",
      expected: "",
      start: l.id,
      path: [l.choices[0].id],
    },
  ];
  const { book } = conversation(g, l.id, new Map());
  return { p, g, l, book };
}

test("a deliberate ending, checked storyboard and valid take leave no gaps", () => {
  const { p, g, l, book } = readyProject();
  assert.deepEqual(readiness(p, g, book, "Connected"), []);
  const unknown = readiness(p, g, undefined, "Disconnected");
  assert.deepEqual(
    unknown.map((x) => x.severity),
    ["Unverified", "Unverified"],
  );
  assert.ok(unknown.some((x) => x.page === "Export"));
  assert.ok(unknown.some((x) => x.page === "Cutscenes"));
  l.text = "New text";
  const changed = readiness(p, g, book, "Connected");
  assert.ok(
    changed.some(
      (x) => x.page === "Production" && x.id === l.id && x.language === "",
    ),
  );
  assert.ok(
    changed.some(
      (x) =>
        x.page === "Cutscenes" &&
        x.id === "0" &&
        x.detail.includes("Project edit"),
    ),
  );
});
test("drill-down targets identify each broken response, entry and scenario", () => {
  const { p, g, l, book } = readyProject();
  l.choices[0].target = "missing";
  const other = line(l.scene);
  other.entry = " platform ";
  g.lines.push(other);
  g.scenarios![0].path = ["not there"];
  const rows = readiness(p, g, book, "Connected");
  assert.ok(rows.some((x) => x.area === "Broken branches" && x.id === l.id));
  assert.ok(
    rows.some((x) => x.area === "Unfinished dialogue" && x.id === other.id),
  );
  assert.ok(
    rows.some((x) => x.area === "Godot references" && x.id === other.id),
  );
  assert.ok(rows.some((x) => x.area === "Narrative tests" && x.id === "walk"));
});
test("a schedule or trigger can reach an isolated line and a silent cue needs no voice", () => {
  const { p, g, l, book } = readyProject();
  const silent = line(l.scene);
  silent.sequence = [{ id: "one", at: 0, kind: "Camera", value: "Pan" }];
  g.lines.push(silent);
  assert.deepEqual(
    readiness(p, g, book, "Connected").map((x) => x.area),
    ["Unreachable lines"],
  );
  silent.trigger = "arrive";
  assert.deepEqual(readiness(p, g, book, "Connected"), []);
  silent.trigger = "";
  g.schedule = [
    {
      id: "route",
      from: 1,
      until: 2,
      npc: "Nell",
      place: "Port",
      line: silent.id,
    },
  ];
  assert.deepEqual(readiness(p, g, book, "Connected"), []);
});
test("translation and recording findings lead to their own language and clear after approval", () => {
  const { p, g, l } = readyProject();
  const c = l.choices[0];
  l.translations.fr = "Dernier train";
  approve(l, "fr");
  const rows = readiness(p, g, undefined, "Connected");
  assert.ok(
    rows.some(
      (x) => x.page === "Localization" && x.id === c.id && x.language === "fr",
    ),
  );
  assert.ok(
    rows.some(
      (x) => x.page === "Production" && x.id === l.id && x.language === "fr",
    ),
  );
  c.translations.fr = "Partir";
  approve(c, "fr");
  saveTake(l, "fr", { audio: "sample", status: "Approved" });
  const { book } = conversation(g, l.id, new Map());
  assert.deepEqual(readiness(p, g, book, "Connected"), []);
});
test("a new project has no false success state and checking never mutates data", () => {
  const p = blank(),
    g = freshGame();
  const before = JSON.stringify([p, g]);
  assert.ok(
    readiness(p, g, undefined, "Unavailable").some(
      (x) => x.severity === "Blocker",
    ),
  );
  assert.equal(JSON.stringify([p, g]), before);
});
