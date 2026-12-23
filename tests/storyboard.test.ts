import { changes, acceptIncoming } from "../shared/exchange.ts";
import { parseScript, materialize } from "../shared/screenplay.ts";
import { reply, turns } from "../shared/conversations.ts";
import { updateCast } from "../shared/speakers.ts";
import { blank } from "../shared/model.ts";
import { schema } from "../shared/schema.ts";
import { continuity } from "../shared/game.ts";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { line, choice, freshGame } from "../shared/game.ts";
import {
  conversation,
  screenplay,
  narration,
  refresh,
  missingLines,
  parseBook,
} from "../shared/storyboard.ts";

test("Storyboard export keeps branches, cycles, endings, cues and locales", () => {
  const a = line("one"),
    b = line("two");
  a.id = "1-a";
  b.id = "1_a";
  a.entry = "station.arrival";
  a.speaker = "Nell";
  a.text = "Go?";
  a.translations = { "pt-BR": "Vamos?" };
  a.sequence = [{ id: "cue", at: 9, kind: "Camera", value: "Pan" }];
  a.choices = [
    { ...choice(), text: "Go", target: b.id, translations: { fr: "Aller" } },
    { ...choice(), text: "Stop" },
  ];
  b.text = "Back";
  b.choices = [{ ...choice(), text: "Continue", target: a.id }];
  const g = { ...freshGame(), lines: [b, a, line("unrelated")] };
  const { book, issues } = conversation(g, a.id, new Map());
  assert.deepEqual(issues, []);
  const [first, second] = book.shots;
  assert.equal(book.shots.length, 2);
  assert.match(first.uid!, /^[a-zA-Z_]\w*$/);
  assert.notEqual(first.uid, second.uid);
  assert.equal(first.key, "station.arrival");
  assert.deepEqual(first.translations?.pt_BR, {
    speaker: "Nell",
    text: "Vamos?",
  });
  assert.equal(first.duration, 9.1);
  assert.equal(first.orchardScene, "one");
  assert.equal(first.routes?.[0].translations?.fr.text, "Aller");
  assert.match(first.routes![0].loc_id!, /^choice_\w+$/);
  assert.deepEqual(
    first.routes!.map(({ label, flag, equals, dest }) => ({
      label,
      flag,
      equals,
      dest,
    })),
    [
      { label: "Go", flag: "", equals: "", dest: second.uid },
      { label: "Stop", flag: "", equals: "", dest: "END" },
    ],
  );
  assert.equal(second.go, first.uid);
  assert.deepEqual(second.routes, []);
  first.routes!.reverse();
  a.choices[0].translations.fr = "Avancer";
  a.entry = "renamed";
  a.text = "Ready?";
  const revised = refresh(parseBook(JSON.stringify(book)), g);
  assert.equal(revised.book.shots[0].text, "Ready?");
  assert.equal(revised.book.shots[0].key, "renamed");
  assert.equal(revised.matched, 2);
  assert.equal(
    revised.book.shots[0].routes?.[1].translations?.fr.text,
    "Avancer",
  );
  assert.equal(revised.book.shots[0].routes?.[1].dest, second.uid);
  assert.equal(first.routes![1].translations?.fr.text, "Aller");
  a.choices[0].text = "Walk";
  const changed = refresh(book, g);
  assert.equal(changed.notes.length, 1);
  assert.equal(
    changed.book.shots[0].routes?.[1].translations?.fr.text,
    "Aller",
  );
});

test("incomplete or lossy exports have blocking issues", () => {
  const l = line("scene");
  l.choices = [{ ...choice(), target: "gone", quest: "gate" }, choice()];
  const result = conversation({ ...freshGame(), lines: [l] }, l.id, new Map());
  assert.equal(result.issues.length, 4);
  assert.throws(() => parseBook('{"version":1,"shots":[{"speaker":1}]}'));
  assert.throws(() => parseBook('{"version":2,"shots":[]}'));
  assert.deepEqual(
    narration("A", ["One", "Two"]).shots.map((s) => s.text),
    ["One", "Two"],
  );
});
test("keyed dialogue edits preserve staging, unmatched shots and unknown top-level fields", () => {
  const original = parseBook(
    JSON.stringify({
      version: 1,
      library: ["set"],
      shots: [
        {
          key: "station.arrival",
          speaker: "Rowan",
          text: "Hey!",
          actors: [{ name: "Rowan" }],
          routes: [{ label: "ok", dest: "END" }],
          translations: { fr: { speaker: "Rowan", text: "Salut" } },
        },
        { title: "Visual beat", zoom: 2 },
        { key: "station.arrival", text: "Hey!" },
      ],
    }),
  );
  const g = freshGame();
  g.lines = missingLines(original, g, "myScene");
  assert.equal(g.lines.length, 1);
  assert.equal(g.lines[0].scene, "myScene");
  assert.equal(g.lines[0].translations.fr, "Salut");
  assert.equal(missingLines(original, g, "another").length, 0);
  g.lines[0].text = "Hey there!";
  const { book, matched } = refresh(original, g);
  assert.equal(matched, 2);
  assert.deepEqual(book.library, original.library);
  assert.deepEqual(book.shots[1], original.shots[1]);
  assert.equal(original.shots[0].text, "Hey!");
  assert.deepEqual(book.shots[0], {
    ...original.shots[0],
    orchardLine: g.lines[0].id,
    orchardBase: JSON.stringify(["Rowan", "Hey there!"]),
    text: "Hey there!",
  });
  g.lines.push({ ...line("other"), entry: "station.arrival", text: "Other" });
  assert.equal(refresh(original, g).matched, 0);
  assert.equal(refresh(original, g).issues.length, 2);
});

test("Screenplay text is linear and never interprets speaker names as commands", () => {
  const a = line("s");
  a.speaker = "Rowan";
  a.text = "A question?\nWAIT: 3";
  a.entry = "station.arrival";
  const draft = () =>
    conversation({ ...freshGame(), lines: [a] }, a.id, new Map()).book;
  assert.equal(
    screenplay(draft()),
    "KEY: station.arrival\nRowan: A question? WAIT: 3",
  );
  assert.equal(screenplay(draft(), true), "Rowan: A question? WAIT: 3");
  a.speaker = "CAMERA";
  assert.equal(screenplay(draft()), "");
  a.speaker = "Rowan";
  a.choices = [{ ...choice(), text: "Reply" }];
  assert.equal(screenplay(draft()), "");
  a.choices = [{ ...choice(), text: "Continue", target: a.id }];
  assert.equal(screenplay(draft()), "");
});

test("public storyboard example works without assets or an engine", () => {
  const doc = readFileSync(
    new URL("../docs/storyboard-v1.md", import.meta.url),
    "utf8",
  );
  const example = parseBook(doc.split("```json")[1].split("```")[0]);
  const [first, second] = example.shots;
  assert.deepEqual(
    first.routes?.map((r) => r.dest),
    [second.uid, "END"],
  );
  assert.deepEqual(
    first.routes?.map((r) => r.translations?.fr.text),
    ["Attendre", "Partir"],
  );
  assert.equal(screenplay(example), "");
  assert.equal(refresh(example, freshGame()).matched, 0);
  assert.throws(() =>
    parseBook(
      JSON.stringify({
        version: 1,
        shots: [{ routes: [{ label: "No destination" }] }],
      }),
    ),
  );
});
test("stale IDs cannot steal a reused key and embedded-only lines keep their keys off", () => {
  const l = { ...line("station"), entry: "arrival", text: "Revised" };
  const g = { ...freshGame(), lines: [l] };
  const original = {
    version: 1 as const,
    shots: [
      { orchardLine: "old", key: "arrival", text: "Original" },
      {
        orchardLine: l.id,
        key: "",
        text: "Old",
        translations: {
          fr: { text: "Bonjour", speaker: "Noémie", recording: "take.ogg" },
        },
      },
    ],
  };
  l.translations.fr = "Salut";
  const { book, matched } = refresh(original, g);
  assert.equal(matched, 1);
  assert.deepEqual(book.shots[0], original.shots[0]);
  assert.equal(book.shots[1].key, "");
  assert.deepEqual(book.shots[1].translations?.fr, {
    speaker: "Noémie",
    text: "Salut",
    recording: "take.ogg",
  });
});

test("linked conversations preserve IDs through joins, cycles, renames and deletion", () => {
  const p = blank(),
    g = freshGame();
  p.game = g;
  const a = line(p.acts[0].chapters[0].scenes[0].id);
  a.character = "cast";
  a.speaker = "Nell";
  g.lines.push(a, line("unrelated"));
  const b = reply(g, a.id)!;
  b.speaker = "Rowan";
  const c = reply(g, b.id)!;
  assert.equal(c.character, "cast");
  assert.equal(c.scene, a.scene);
  a.choices.push({ ...choice(), target: c.id });
  c.choices.push({ ...choice(), target: a.id });
  assert.equal(reply(g, a.id, a.choices[0].id), undefined);
  assert.deepEqual(
    turns(g, a.id).map((x) => x.id),
    [a.id, b.id, c.id],
  );
  p.entries.push({
    id: "cast",
    title: "New name",
    body: "",
    aliases: [],
    tags: [],
    category: "Character",
    always: false,
    manual: false,
  });
  updateCast(p);
  assert.equal(
    schema.parse(p).game?.lines.find((l) => l.id === c.id)?.speaker,
    "New name",
  );
  p.entries = [];
  updateCast(p);
  assert.equal(a.speaker, "New name");
  assert.ok(continuity(p).some((x) => x.includes("missing character")));
});

test("screenplay preserves ordered cues, pauses, expression and a silent finish", () => {
  const parsed = parseScript(
    "SCENE: Platform\nNell enters from left\nWAIT: 2\nCAMERA: Wide\nNell [happy]: Hi\nTRANSITION: Fade out",
  );
  assert.deepEqual(parsed.issues, []);
  const lines = materialize(parsed.beats, "scene", []);
  assert.equal(lines.length, 2);
  assert.equal(lines[0].emotion, "happy");
  assert.equal(lines[0].sequence?.[3].at, 2);
  assert.equal(lines[0].choices[0].target, lines[1].id);
  const draft = conversation({ ...freshGame(), lines }, lines[0].id, new Map());
  assert.deepEqual(draft.issues, []);
  assert.equal(draft.book.shots[1].text, "");
  assert.equal(parseScript("WAIT: -1\nNell [bad: Hi").issues.length, 2);
});
test("three-way dialogue exchange exposes conflicts, repeated shots and stale edits", () => {
  const l = line("s");
  l.text = "Base";
  const g = { ...freshGame(), lines: [l] };
  const { book } = conversation(g, l.id, new Map());
  l.text = "Local";
  assert.deepEqual(changes(book, g), []);
  book.shots[0].text = "External";
  const incoming = changes(book, g);
  assert.equal(incoming[0].status, "Conflict");
  l.text = "New";
  assert.equal(acceptIncoming(g, incoming), false);
  l.text = "Base";
  assert.equal(changes(book, g)[0].status, "External edit");
  book.shots.push({ ...book.shots[0], text: "Other" });
  assert.equal(changes(book, g)[0].status, "Repeated line");
  assert.equal(acceptIncoming(g, changes(book, g)), false);
  assert.equal(acceptIncoming(g, [changes(book, g)[0]]), true);
  assert.equal(l.text, "External");
});

import {
  review,
  approve,
  take,
  saveTake,
  sheet,
} from "../shared/production.ts";
import { gameSchema } from "../shared/schema.ts";
test("Locale approvals and takes are bound to exact scripts and voices", () => {
  const l = line("scene");
  l.speaker = "=Actor";
  l.text = "Hello";
  l.choices = [choice()];
  l.choices[0].text = "Bye";
  for (const item of [l, ...l.choices]) {
    assert.equal(review(item, "fr"), "Missing");
    assert.throws(() => approve(item, "fr"));
    item.translations.fr = "Salut";
    approve(item, "fr");
    assert.equal(review(item, "fr"), "Approved");
    item.text += "!";
    assert.equal(review(item, "fr"), "Review");
    approve(item, "fr");
  }
  const audio = "data:audio/wav;base64,AABB";
  saveTake(l, "fr", { audio, seconds: 2.4, status: "Recorded" });
  saveTake(l, "", { audio, seconds: 3, status: "Recorded" });
  const game = gameSchema.parse({ ...freshGame(), lines: [l] });
  assert.equal(take(game.lines[0], "fr").stale, false);
  assert.ok(sheet([l], "fr").includes("'=Actor"));
  const book = conversation(game, l.id, new Map()).book;
  assert.deepEqual(book.shots[0].orchardTiming, { fr: 2.4, source: 3 });
  assert.ok(!JSON.stringify(book).includes("base64"));
  l.translations.fr += "!";
  assert.equal(review(l, "fr"), "Review");
  assert.equal(take(l, "fr").stale, true);
  assert.equal(take(l, "").stale, false);
  assert.deepEqual(
    refresh(book, { ...game, lines: [l] }).book.shots[0].orchardTiming,
    { source: 3 },
  );
  l.speaker = "Other";
  assert.ok(take(l, "").stale);
  saveTake(l, "fr", { audio: "invalid" });
  assert.throws(() => gameSchema.parse({ ...game, lines: [l] }));
});
