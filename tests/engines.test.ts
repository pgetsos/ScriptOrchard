import { test } from "node:test";
import assert from "node:assert/strict";
import { DOMParser } from "@xmldom/xmldom";
import { planOf, type Plan } from "../shared/engines/plan.ts";
import { writeInk } from "../shared/engines/ink.ts";
import { writeTwee, writeTwineHtml } from "../shared/engines/twine.ts";
import { writeYarn } from "../shared/engines/yarn.ts";
import {
  advance,
  available,
  choice,
  freshGame,
  isAuto,
  line,
  meets,
  start,
  type State,
} from "../shared/game.ts";
import type { Game } from "../shared/model.ts";
import { simulate } from "../shared/simulate.ts";
import { startLines } from "../shared/story.ts";
import { ink, sugarcube, twee, yarn, type Session } from "./engineScripts.ts";
import { nasty, within } from "./hostileFiles.ts";
import { random, type Random } from "./random.ts";
import { gameWithHandoffs } from "./randomGame.ts";

const engines: Record<string, (plan: Plan) => Session> = {
  Ink: (plan) => ink(writeInk(plan)),
  Yarn: (plan) => yarn(writeYarn(plan)),
  Twine: (plan) => sugarcube(twee(writeTwee(plan))),
};
const longest = 30;
/** What the app shows from here up to the next choice of the player. */
function show(g: Game, from: State) {
  const texts: string[] = [];
  let s = from;
  while (s.at && texts.length < longest) {
    const l = g.lines.find((x) => x.id === s.at)!;
    texts.push(l.text);
    const [first] = l.choices;
    if (!first || !isAuto(first, l)) {
      const open = l.choices.filter((c) => available(g, s, c));
      return { s, texts, open };
    }
    if (!available(g, s, first)) break;
    s = advance(g, s, first);
  }
  return { s, texts, open: [] };
}

for (const [name, open] of Object.entries(engines))
  test(name + ": the same choices and the same numbers as in the app", () => {
    let steps = 0,
      quests = 0,
      handoffs = 0;
    for (let seed = 1; seed <= 1500; seed++) {
      const g = gameWithHandoffs(seed);
      const plan = planOf("Game " + seed, g);
      const r = random(seed);
      for (const [n, l] of startLines(g).entries()) {
        const session = open(plan);
        const part = plan.parts[g.lines.indexOf(l)];
        let s = start(g, l.id);
        const say = `Game ${seed}, start ${n}`;
        if (!meets(s, l.requirements ?? [])) {
          assert.deepEqual(session.start(part.name), {
            texts: [],
            choices: [],
          });
          continue;
        }
        let shown = session.start(part.name);
        for (let turn = 0; turn < 12; turn++) {
          const real = show(g, s);
          s = real.s;
          assert.deepEqual(
            shown.texts.slice(0, longest),
            real.texts,
            say + " texts",
          );
          if (real.texts.length >= longest) break;
          handoffs += real.texts.length - 1;
          assert.deepEqual(
            shown.choices,
            real.open.map((c) => c.text),
            say + " choices",
          );
          for (const [i, v] of g.variables.entries()) {
            const value = session.value(plan.variables[i].name);
            assert.ok(
              Math.abs(value - s.values[v.id]) < 1e-4,
              `${say} ${v.id}: ${value}, not ${s.values[v.id]}`,
            );
          }
          for (const [i, q] of g.quests.entries()) {
            const state = s.done.includes(q.id)
              ? 1
              : s.failed?.includes(q.id)
                ? 2
                : 0;
            assert.equal(session.value(plan.quests[i].name), state, say);
            if (state) quests++;
          }
          if (!real.open.length) break;
          const pick = r.below(real.open.length);
          s = advance(g, s, real.open[pick]);
          shown = session.pick(pick);
          steps++;
        }
      }
    }
    assert.ok(
      steps > 2000 && quests > 1000 && handoffs > 200,
      `${steps} ${quests} ${handoffs}`,
    );
  });

test("Choices that are left out are those the route check never reaches", () => {
  for (let seed = 1; seed <= 300; seed++) {
    const g = gameWithHandoffs(seed);
    const plan = planOf("T", g);
    const kept = new Set(plan.parts.flatMap((p) => p.options.map((o) => o.id)));
    const missing = new Set(simulate(g).missing.map((x) => x.id));
    for (const l of g.lines)
      for (const c of l.choices)
        if (!kept.has(c.id))
          assert.ok(
            missing.has(c.id) || missing.has(l.id),
            `Game ${seed}: ${c.id}`,
          );
    // Each of them has a name in the list before the download.
    const listed = plan.losses
      .list()
      .find((x) => x.reason.startsWith("Left out"));
    const gone = g.lines.flatMap((l) => l.choices).length - kept.size;
    assert.equal(listed?.items.length ?? 0, gone);
  }
});

/** Texts, names and notes made of the signs of all formats. */
function nastyGame(r: Random): Game {
  const g = freshGame();
  g.variables = [0, 1, 2].map((n) => ({
    id: nasty(r) + n,
    title: nasty(r),
    kind: "Number",
    initial: r.pick([0, -3, 0.25, 1e21, -7e-7]),
    character: nasty(r),
  }));
  g.quests = [
    {
      id: "q" + nasty(r),
      title: nasty(r),
      objectives: nasty(r),
      requirements: nasty(r),
      rewards: nasty(r),
      dependencies: [],
      conditions: [],
      effects: [],
      steps: [{ id: "s", title: nasty(r), optional: true, conditions: [] }],
    },
  ];
  const ids = [0, 1, 2].map((n) => nasty(r) + n);
  g.lines = ids.map((id, n) => ({
    ...line(""),
    id,
    entry: r.chance(0.6) ? nasty(r) : undefined,
    trigger: r.chance(0.6) ? nasty(r) : undefined,
    speaker: r.chance(0.3) ? "" : nasty(r),
    text: nasty(r, 14),
    kind: nasty(r),
    emotion: nasty(r),
    direction: nasty(r),
    cue: nasty(r),
    animation: nasty(r),
    sequence: [{ id: "x" + n, at: 1, kind: nasty(r), value: nasty(r) }],
    choices: [
      {
        ...choice(),
        id: "c" + n + nasty(r),
        text: nasty(r),
        consequence: nasty(r),
        target: r.pick(ids),
        quest: g.quests[0].id,
      },
      { ...choice(), id: "d" + n, text: nasty(r), target: r.pick(ids) },
    ],
  }));
  g.schedule = [
    {
      id: "z",
      npc: nasty(r),
      place: nasty(r),
      from: 1,
      until: 2,
      line: ids[0],
    },
  ];
  return g;
}
const words = (text: string) => text.replace(/\s+/gu, " ").trim();
test("Text made of special signs comes out as it went in", () => {
  for (let seed = 1; seed <= 1500; seed++) {
    const g = nastyGame(random(seed));
    const say = "Game " + seed;
    const plan = planOf(nasty(random(seed + 9e6)), g);
    const story = ink(writeInk(plan)),
      spinner = yarn(writeYarn(plan)),
      twine = sugarcube(twee(writeTwee(plan)));
    for (const [i, l] of g.lines.entries()) {
      const { name } = plan.parts[i];
      const speaker = words(l.speaker);
      const text = words(l.text);
      const said = text ? (speaker ? speaker + ": " : "") + text : "";
      const choices = l.choices.map((c) => words(c.text) || "…");
      // Yarn repeats the speaker for each paragraph.
      const colon = speaker.replaceAll(":", "\u2236");
      const results: [Session, (texts: string[]) => string][] = [
        [story, (x) => x.join(" ")],
        [twine, (x) => x.join(" ")],
        [
          spinner,
          (x) =>
            (speaker && x.length ? speaker + ": " : "") +
            x
              .map((y) => (speaker ? y.slice(colon.length + 1).trim() : y))
              .join(" "),
        ],
      ];
      for (const [session, join] of results) {
        for (const q of plan.quests) session.set(q.name, 0);
        const shown = session.start(name);
        assert.equal(words(join(shown.texts)), said, say);
        assert.deepEqual(shown.choices.map(words), choices, say);
        // The first choice completes the quest and is gone afterwards.
        session.pick(0);
        assert.equal(session.value(plan.quests[0].name), 1);
      }
      // Ink hands the notes to the game as tags.
      const tags = story.tags.find((x) => x[0] === words("id:" + l.id));
      assert.equal(!!tags, plan.parts[i].text.length > 0, say);
      if (tags && words(l.emotion!))
        assert.ok(tags.includes("emotion: " + words(l.emotion!)), say);
    }
    // Twine reads the same passages from the HTML file.
    const html = writeTwineHtml(plan);
    const root = new DOMParser().parseFromString(
      html
        .slice(html.indexOf("<tw-storydata"), html.indexOf("</body>"))
        .replace(" hidden>", ">"),
      "text/xml",
    ).documentElement!;
    const passages = [...root.getElementsByTagName("tw-passagedata")].map(
      (p) => [p.getAttribute("name"), p.textContent!.trim()],
    );
    const same = [...twee(writeTwee(plan)).values()]
      .slice(2)
      .map((p) => [p.name, p.text.trim()]);
    assert.deepEqual(passages, same);
    const first = root.getAttribute("startnode");
    assert.equal(passages[Number(first) - 1][0], plan.starts[0].name);
  }
});

test("An event starts the first line whose requirements hold", () => {
  const g = freshGame();
  g.variables = [
    { id: "v", title: "Rain", kind: "Flag", initial: 0, character: "" },
  ];
  const needs = (value: number) => [{ variable: "v", op: "=" as const, value }];
  g.lines = [
    {
      ...line(""),
      id: "a",
      text: "Wet",
      trigger: "door",
      requirements: needs(1),
    },
    {
      ...line(""),
      id: "b",
      text: "Snow",
      trigger: "door",
      requirements: needs(2),
    },
    { ...line(""), id: "c", text: "Dry", trigger: "door" },
    { ...line(""), id: "d", text: "Never", trigger: "door" },
    {
      ...line(""),
      id: "e",
      text: "Wet",
      trigger: "roof",
      requirements: needs(1),
    },
  ];
  const plan = planOf("T", g);
  for (const open of Object.values(engines))
    for (const [rain, door, roof] of [
      [0, ["Dry"], []],
      [1, ["Wet"], ["Wet"]],
      [2, ["Snow"], []],
    ] as const) {
      const session = open(plan);
      session.set("rain", rain);
      assert.deepEqual(session.start("event_door").texts, door);
      assert.deepEqual(session.start("event_roof").texts, roof);
    }
});

test("Names that code uses are kept, all others are simple and stay the same", () => {
  const g = freshGame();
  g.variables = ["trust", "not", undefined, undefined].map((key, i) => ({
    id: "v" + i,
    ...(key ? { key } : {}),
    title: "Εμπιστοσύνη",
    kind: "Number",
    initial: 0,
    character: "",
  }));
  g.lines = [
    { ...line(""), id: "one", speaker: "Mira", entry: "harbour" },
    { ...line(""), id: "two", speaker: "日本", entry: "Tavern door!" },
    { ...line(""), id: "three", speaker: "日本", entry: "trust" },
    { ...line(""), id: "four", speaker: "Ivo" },
  ];
  const { variables, parts, losses } = planOf("T", g);
  assert.deepEqual(
    variables.map((v) => v.name),
    ["trust", "not_2", "empistosyni", "empistosyni_2"],
  );
  const names = parts.map((p) => p.name);
  assert.deepEqual(names.slice(0, 3), ["harbour", "tavern_door", "trust_2"]);
  assert.match(names[3], /^ivo_[a-z0-9]+$/);
  assert.deepEqual(losses.list()[0].items, [
    "not is not_2",
    "Εμπιστοσύνη is empistosyni",
    "Εμπιστοσύνη is empistosyni_2",
    "Tavern door! is tavern_door",
    "trust is trust_2",
  ]);
  // Another line before it changes no name.
  g.lines.unshift({ ...line(""), id: "zero", speaker: "Ivo" });
  assert.equal(planOf("T", g).parts.at(-1)!.name, names[3]);
});

test("What a format can’t hold is in the list, by name", () => {
  const g = freshGame();
  g.variables = [
    {
      id: "v",
      title: "Exact",
      kind: "Number",
      initial: 0.123456,
      character: "",
    },
    { id: "w", title: "Huge", kind: "Number", initial: 3e9, character: "" },
  ];
  g.lines = [
    {
      ...line(""),
      id: "a",
      speaker: "Dr: No",
      text: "One\nTwo  spaces",
      emotion: "Calm",
      audio: "media:12345678",
      translations: { el: "Ένα" },
      choices: [
        { ...choice(), id: "c", text: "", target: "a" },
        { ...choice(), id: "d", text: "Lost", target: "gone" },
      ],
    },
    { ...line(""), id: "b", text: "Note: this" },
    { ...line(""), id: "e", speaker: "Mira" },
  ];
  g.schedule = [
    { id: "s", npc: "Mira", place: "Inn", from: 1, until: 2, line: "a" },
  ];
  g.scenarios = [
    { id: "t", title: "Ending", start: "a", path: [], expected: "" },
  ];
  const list = (write: (plan: Plan) => string) => {
    const plan = planOf("T", g);
    write(plan);
    return plan.losses.list().map((l) => l.reason + " → " + l.items.join("; "));
  };
  const common = [
    /Left out, because players can never.* → Dr: No · One Two spaces › Lost$/,
    /Choices without text.* → Dr: No · One Two spaces › c$/,
    /Extra spaces.* → Dr: No/,
    /Nothing is shown.* → Mira · e$/,
    /translations.* → el, 1 text$/,
    /recordings.* → Dr: No/,
    /schedule.* → Mira · Inn · 1 to 2$/,
    /saved tests → Ending$/,
  ];
  const has = (reasons: string[], wanted: RegExp[]) => {
    for (const x of wanted)
      assert.ok(
        reasons.some((y) => x.test(y)),
        x + " in\n" + reasons.join("\n"),
      );
  };
  has(list(writeInk), [
    ...common,
    /rounds.* → Exact; Huge$/,
    /one paragraph.* → Dr: No/,
  ]);
  has(list(writeYarn), [
    ...common,
    /rounds.* → Exact; Huge$/,
    /one paragraph.* → Dr: No/,
    /Speaker names with a colon.* → Dr: No$/,
    /Narration with a colon.* → Narration · Note: this$/,
    /comments.*emotions.* → Dr: No/,
  ]);
  has(list(writeTwee), [...common, /comments.*emotions.* → Dr: No/]);
});

test("Long games are written in little time, and an empty one too", () => {
  const g = freshGame();
  g.variables = Array.from({ length: 200 }, (_, i) => ({
    id: "v" + i,
    title: "Trust",
    kind: "Number",
    initial: 0,
    character: "",
  }));
  g.lines = Array.from({ length: 5000 }, (_, i) => ({
    ...line(""),
    id: "l" + i,
    entry: "The same name",
    trigger: "event " + (i % 1000),
    text: "Text ".repeat(20),
    choices: Array.from({ length: 3 }, (_, n) => ({
      ...choice(),
      text: "Go",
      target: "l" + ((i + n) % 5000),
      effects: [{ variable: "v" + (i % 200), op: "add" as const, value: 1 }],
    })),
  }));
  within(8000, "5,000 lines", () => {
    for (const write of [writeInk, writeYarn, writeTwee, writeTwineHtml])
      write(planOf("T", g));
  });
  const none = planOf("", freshGame());
  assert.equal(ink(writeInk(none)).opening().texts.length, 0);
  yarn(writeYarn(none));
  sugarcube(twee(writeTwee(none)));
  writeTwineHtml(none);
});
