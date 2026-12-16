import test from "node:test";
import assert from "node:assert/strict";
import { freshGame, line, choice } from "../server/game.ts";
import { reply } from "../server/conversations.ts";
import { gameSchema } from "../server/schema.ts";
import {
  authorOutline,
  isHandoff,
  nextCue,
  readingTime,
  recentVoices,
  speakerTint,
} from "../src/author.ts";

test("folding one branch preserves the shared turn, loop, numbering and stored links", () => {
  const g = freshGame();
  const [a, b, c, d] = (g.lines = ["Start", "One", "Two", "Join"].map(
    (text) => ({
      ...line("stage"),
      text,
    }),
  ));
  function connect(from: typeof a, target: string) {
    const link = { ...choice(), target };
    from.choices.push(link);
    return link.id;
  }
  const left = connect(a, b.id);
  const right = connect(a, c.id);
  connect(b, d.id);
  connect(c, d.id);
  connect(d, a.id);
  connect(d, "gone");
  const original = structuredClone(g);
  const first = authorOutline(g, a.id, new Set([left]));
  assert.equal(first.rows.length, 4);
  assert.equal(first.visible.has(b.id), false);
  assert.equal(first.visible.has(d.id), true);
  assert.equal(first.numbers.get(d.id), 4);
  assert.equal(first.numbers.has("gone"), false);
  assert.deepEqual(first.incoming.get(d.id), [b, c]);
  const second = authorOutline(g, a.id, new Set([left, right]));
  assert.deepEqual([...second.visible], [a.id]);
  assert.deepEqual(g, original);
});

test("automatic handoffs leave authored or translated options visible", () => {
  const g = freshGame();
  const first = { ...line("stage"), speaker: "Zoë", character: "pilot" };
  g.lines.push(first);
  const second = reply(g, first.id)!;
  second.speaker = "林";
  const third = reply(g, second.id)!;
  const edge = first.choices[0];
  assert.equal(isHandoff(first, edge), true);
  assert.equal(third.speaker, "Zoë");
  assert.equal(third.character, "pilot");
  assert.equal(
    speakerTint(first),
    speakerTint({ ...third, speaker: "Renamed" }),
  );
  assert.deepEqual(recentVoices(g.lines, 2), [second]);
  edge.translations.fr = "Continuer";
  assert.equal(isHandoff(first, edge), false);
  delete edge.translations.fr;
  edge.conditions.push({ variable: "ready", op: "=", value: 1 });
  assert.equal(isHandoff(first, edge), false);
  edge.conditions.length = 0;
  edge.text = "Carry on";
  assert.equal(isHandoff(first, edge), false);
  first.choices.push(choice());
  edge.text = "Continue";
  assert.equal(isHandoff(first, edge), false);
});

test("inline wait cues use seconds and leave room for subsequent directions", () => {
  const l = line("stage");
  l.text = "🚀".repeat(16);
  assert.equal(readingTime(l), 1);
  assert.equal(nextCue(l, "Pause", "-1"), undefined);
  assert.equal(nextCue(l, "Pause", "NaN"), undefined);
  assert.equal(nextCue(l, "Camera", "  "), undefined);
  l.sequence = [{ ...nextCue(l, "Pause", "2.5")!, id: "pause" }];
  const cam = nextCue(l, "Camera", "Close on the door")!;
  assert.equal(cam.at, 2.5);
  l.sequence.push({ ...cam, id: "camera" });
  assert.equal(nextCue(l, "Pause", "598"), undefined);
  assert.equal(readingTime(l), 3);
  assert.equal(
    gameSchema.safeParse({ ...freshGame(), lines: [l] }).success,
    true,
  );
});
