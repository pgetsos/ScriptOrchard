import { test } from "node:test";
import assert from "node:assert/strict";
import { strToU8 } from "fflate";
import { planOf } from "../shared/engines/plan.ts";
import { addStory, readTwine } from "../shared/engines/readTwine.ts";
import { writeTwee, writeTwineHtml } from "../shared/engines/twine.ts";
import { choice, freshGame, line } from "../shared/game.ts";
import type { Line } from "../shared/model.ts";
import { gameSchema } from "../shared/schema.ts";
import { nasty, within } from "./hostileFiles.ts";
import { random } from "./random.ts";

const read = (text: string, speakers = false) =>
  readTwine(strToU8(text), { speakers });
const words = (text: string) => text.replace(/\s+/gu, " ").trim();
/** Who says what, and where the choices lead, without the ids. */
const shape = (lines: Line[]) => {
  const at = new Map(lines.map((l, i) => [l.id, i]));
  return lines.map((l) => [
    words(l.speaker),
    words(l.text),
    l.choices.map((c) => [words(c.text), at.get(c.target) ?? c.target]),
  ]);
};

test("Every kind of Twine link becomes a choice", () => {
  const { title, lines, losses, spoken } = read(`:: StoryTitle
The tide

:: StoryData
{"ifid":"X","format":"Harlowe","start":"Harbour"}

:: Tavern \\{old\\} [inn dark] {"position":"300,50.5","size":"100,100"}
Warm &amp; loud.
[[Leave->Harbour]]

:: Harbour {"position":"100,200"}
Mira: Where to?
[[The inn|Tavern {old}]]
[[Harbour<-Stay]]
[[Harbour]]
[[Nowhere|Gone]]
[[Pay|Harbour][$coins to $coins - 1]]
<<link "Sing" "Harbour">><<set $song to 1>><</link>>

:: Style [stylesheet]
body { color: red }

:: StoryInit
<<set $coins to 3>>
`);
  assert.equal(title, "The tide");
  assert.equal(spoken, 1);
  assert.deepEqual(shape(lines), [
    [
      "",
      "Mira: Where to?",
      [
        ["The inn", 1],
        ["Stay", 0],
        ["Harbour", 0],
        ["Nowhere", ""],
        ["Pay", 0],
        ["Sing", 0],
      ],
    ],
    ["", "Warm & loud.", [["Leave", 0]]],
  ]);
  assert.deepEqual(
    lines.map((l) => [l.entry, l.position]),
    [
      ["Harbour", { x: 100, y: 200 }],
      [undefined, { x: 300, y: 50 }],
    ],
  );
  const named = Object.fromEntries(
    losses.map((l) => [l.reason.split(/[.,] /)[0], l.items]),
  );
  assert.deepEqual(named["Left out"], ["Style", "StoryInit"]);
  assert.deepEqual(named["These links lead to no passage"], [
    "Harbour › Nowhere",
  ]);
  assert.deepEqual(named["Code and comments are left out of these passages"], [
    "Harbour: <<set $song to 1>>",
  ]);
});

test("An exported game comes back with its words, links and places", () => {
  for (let seed = 1; seed <= 600; seed++) {
    const r = random(seed);
    const g = freshGame();
    const ids = Array.from({ length: 1 + r.below(5) }, (_, i) => "l" + i);
    g.lines = ids.map((id) => ({
      ...line(""),
      id,
      speaker: r.chance(0.3) ? "" : nasty(r).replaceAll(":", ""),
      text: nasty(r, 12),
      position: { x: r.below(900), y: r.below(900) },
      choices: Array.from({ length: r.below(3) }, () => ({
        ...choice(),
        text: nasty(r),
        target: r.pick(ids),
      })),
    }));
    const plan = planOf("T", g);
    const want = shape(
      g.lines.map((l) => {
        const text = words(l.text);
        const speaker = words(l.speaker);
        return {
          ...l,
          speaker: "",
          text: text && speaker ? speaker + ": " + text : text,
          choices: l.choices.map((c) => ({ ...c, text: words(c.text) || "…" })),
        };
      }),
    );
    for (const file of [writeTwee(plan), writeTwineHtml(plan)]) {
      const { lines } = readTwine(strToU8(file));
      assert.deepEqual(shape(lines), want, "Game " + seed);
      assert.deepEqual(
        lines.map((l) => l.position),
        g.lines.map((l) => l.position),
      );
      assert.equal(lines[0].entry, plan.starts[0].name);
      const next = freshGame();
      addStory(next, { lines }, "s");
      const checked = gameSchema.safeParse(next);
      assert.ok(checked.success, String(checked.error));
    }
  }
});

test("Names before a colon can become speakers, and start names stay unique", () => {
  const text = ":: Start\nMira: Hello: you\n[[Go->End]]\n\n:: End\nThe end.\n";
  const { lines } = read(text, true);
  assert.deepEqual(shape(lines), [
    ["Mira", "Hello: you", [["Go", 1]]],
    ["", "The end.", []],
  ]);
  const g = freshGame();
  addStory(g, read(text), "s");
  addStory(g, read(text), "s");
  addStory(g, read(text), "s");
  assert.deepEqual(
    g.lines.flatMap((l) => l.entry ?? []),
    ["Start", "Start 2", "Start 3"],
  );
  assert.ok(g.lines.every((l) => l.scene === "s"));
});

test("Windows files, archives and stories in circles", () => {
  const wide = ":: Áρχή\r\n[[Ξανά|Áρχή]]\r\n";
  const bytes = new Uint8Array(Buffer.from("\ufeff" + wide, "utf16le"));
  const { lines } = readTwine(bytes);
  assert.equal(lines[0].entry, "Áρχή");
  assert.equal(lines[0].choices[0].target, lines[0].id);
  const story = (name: string) =>
    `<tw-storydata name="${name}" startnode="1"><tw-passagedata pid="1" name="A" tags="">${name}</tw-passagedata></tw-storydata>`;
  const archive = read(story("One") + story("Two &amp; three"));
  assert.deepEqual(
    archive.lines.map((l) => l.text),
    ["One"],
  );
  assert.deepEqual(archive.losses[0].items, ["Two & three"]);
});

test("Files that are no story, damaged or without end are refused in time", () => {
  const refuse = (text: string, reason: RegExp) =>
    within(4000, String(reason), () => assert.throws(() => read(text), reason));
  refuse("", /not a Twine story|no text/);
  refuse("<html></html>", /not a Twine story/);
  refuse("<tw-storydata name='x'", /damaged/);
  refuse("<tw-storydata>", /no passages/);
  refuse("<tw-storydata><tw-passagedata name='a'>", /damaged/);
  refuse("<tw-storydata " + "a ".repeat(1_000_000), /damaged/);
  refuse(":: StoryInit\nx", /no passages/);
  refuse(":: a\n".repeat(3_000_000), /20,000/);
  refuse(":: a\n" + "[[b]]".repeat(300_000), /too many links/);
  const long: [string, string][] = [
    ["brackets", "[[".repeat(3_000_000)],
    ["macros", "<<".repeat(3_000_000)],
    ["comments", "/*".repeat(3_000_000)],
    ["both", "<<a>>[[".repeat(1_000_000)],
    ["spaces", " ".repeat(5_000_000) + "x"],
    ["codes", "&".repeat(5_000_000)],
    ["colons", "a:".repeat(3_000_000)],
    ["quotes", '[["' + '" '.repeat(2_000_000) + "|a]]"],
    ["code signs", "(a".repeat(3_000_000)],
    ["heading", "\n:: " + "\\[".repeat(2_000_000)],
  ];
  for (const [name, text] of long)
    within(4000, name, () => void read(":: a\n" + text));
});
