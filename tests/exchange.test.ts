import assert from "node:assert/strict";
import { test } from "node:test";
import {
  changes,
  canAccept,
  safeChanges,
  reviewShots,
  decisionKey,
  acceptIncoming,
} from "../shared/exchange.ts";
import { freshGame, line } from "../shared/game.ts";
import { parseScript, materialize } from "../shared/screenplay.ts";
import {
  conversation,
  estimateShot,
  refresh,
  parseBook,
} from "../shared/storyboard.ts";

test("screenplay editor maps each cue to its beat without publishing editor offsets", () => {
  const draft = parseScript(
    "SCENE: Platform\n\nWAIT: 4.2s\nMira [surprised]: Hello\n\nACTION: Wave\nSFX: Bell",
  );
  assert.deepEqual(draft.spans, [
    { start: 0, end: 3 },
    { start: 5, end: 6 },
  ]);
  assert.equal(estimateShot(draft.beats[0].text, draft.beats[0].cues), 4.2);
  const lines = materialize(draft.beats, "platform", []);
  const { book } = conversation(
    { ...freshGame(), lines },
    lines[0].id,
    new Map(),
  );
  assert.equal(book.shots[0].duration, 4.2);
  assert.equal(book.shots[1].duration, 3);
  assert.equal(book.shots[0].spans, undefined);
  assert.deepEqual(parseScript("WAIT: 700").issues, [
    "Line 1 · Use a positive wait within 599 seconds.",
  ]);
});

test("safe batch exchange leaves unversioned, conflicting and speaker changes for review", () => {
  const game = freshGame();
  const lines = (game.lines = ["North", "South", "West", "East", "Centre"].map(
    (text) => ({ ...line("s"), speaker: "Mira", text }),
  ));
  const book = parseBook(
    JSON.stringify({
      version: 1,
      shots: lines.map((l) => ({
        orchardLine: l.id,
        key: l.id,
        speaker: "Mira",
        text: l.text + "!",
        orchardBase: JSON.stringify([l.speaker, l.text]),
        zoom: 2,
        routes: [{ label: "Stay", dest: "END" }],
        translations: { fr: { text: "Bonjour", speaker: "Mira" } },
      })),
    }),
  );
  book.shots[1].speaker = "Sam";
  book.shots[2].orchardBase = "invalid";
  lines[3].text = "Local";
  const list = changes(book, game),
    safe = safeChanges(list);
  assert.deepEqual(
    safe.map((c) => c.shot),
    [1, 5],
  );
  assert.deepEqual(reviewShots(book, game), [
    "External edit",
    "External edit",
    "Unversioned",
    "Conflict",
    "External edit",
  ]);
  assert.equal(canAccept(game, book, safe), true);
  lines[4].text = "Concurrent edit";
  assert.equal(canAccept(game, book, safe), false);
  assert.equal(acceptIncoming(game, safe), false);
  assert.equal(lines[0].text, "North");
  assert.notEqual(
    decisionKey(safe[1]),
    decisionKey(changes(book, game).at(-1)!),
  );
  lines[4].text = "Centre";
  assert.equal(acceptIncoming(game, safe), true);
  assert.deepEqual(
    lines.map((l) => l.text),
    ["North!", "South", "West", "Local", "Centre!"],
  );
  const updated = refresh(book, game).book;
  assert.equal(updated.shots[0].zoom, 2);
  assert.deepEqual(updated.shots[0].routes, book.shots[0].routes);
  assert.deepEqual(updated.shots[0].translations, book.shots[0].translations);
  assert.equal(canAccept(game, book, safe), false);
});

test("repeated shots with different baselines never enter safe batches in either order", () => {
  const game = freshGame();
  const l = { ...line("s"), text: "First" };
  game.lines = [l];
  const shot = {
    orchardLine: l.id,
    text: "Second",
    orchardBase: '["","First"]',
  };
  const older = { ...shot, orchardBase: '["","Draft"]' };
  const original = changes({ version: 1, shots: [shot] }, game);
  assert.equal(safeChanges(original).length, 1);
  for (const shots of [
    [shot, older],
    [older, shot],
  ]) {
    const book = { version: 1 as const, shots };
    const edits = changes(book, game);
    assert.equal(edits.length, 1);
    assert.equal(edits[0].status, "Repeated line");
    assert.equal(safeChanges(edits).length, 0);
    assert.equal(canAccept(game, book, original), false);
  }
});

test("exchange distinguishes missing IDs, new keys, ambiguous mappings and visual beats", () => {
  const game = freshGame();
  game.lines = [line("s"), line("s")];
  for (const l of game.lines) l.entry = "repeat";
  assert.deepEqual(
    reviewShots(
      {
        version: 1,
        shots: [
          { orchardLine: "gone", key: "repeat" },
          { key: "repeat", text: "X" },
          { key: "new", text: "Y" },
          { text: "Z" },
          { title: "Pan" },
        ],
      },
      game,
    ),
    [
      "Removed or missing source",
      "Ambiguous key",
      "New line",
      "Unmatched",
      "Visual beat",
    ],
  );
});
