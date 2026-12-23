import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { packEngine } from "../shared/engines/packs.ts";
import { writeUnity } from "../shared/engines/unity.ts";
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
import { startLines } from "../shared/story.ts";
import { hash, readInline } from "../shared/voice.ts";
import { nasty, within } from "./hostileFiles.ts";
import { random } from "./random.ts";
import { gameWithHandoffs } from "./randomGame.ts";

const root = fileURLToPath(new URL("..", import.meta.url));
const found = (command: string) =>
  !spawnSync(command, ["--help"], { stdio: "ignore", timeout: 60_000 }).error;
const skip =
  found("mcs") && found("mono")
    ? false
    : "needs a C# compiler: mcs and mono on the PATH";
/** Compiles the scripts once and runs commands through them. */
let folder = "";
function play(commands: string[], story?: string) {
  if (!folder) {
    folder = mkdtempSync(join(tmpdir(), "orchard-unity-"));
    for (const from of ["src/unity", "src/unity/Editor", "tests/unity"])
      for (const file of readdirSync(join(root, from)))
        if (file.endsWith(".cs"))
          copyFileSync(join(root, from, file), join(folder, file));
    const names = readdirSync(folder);
    const built = spawnSync(
      "mcs",
      ["-langversion:7", "-warnaserror", "-out:play.exe", ...names],
      { cwd: folder, encoding: "utf8" },
    );
    assert.equal(built.status, 0, built.stdout + built.stderr);
  }
  if (story) {
    mkdirSync(join(folder, "Story"));
    writeFileSync(join(folder, "Story/story.json"), story);
  }
  writeFileSync(join(folder, "input.txt"), commands.join("\n") + "\n");
  const ran = spawnSync("mono", ["play.exe"], {
    cwd: folder,
    encoding: "utf8",
  });
  assert.equal(ran.status, 0, ran.stdout + ran.stderr);
  const lines = readFileSync(join(folder, "output.txt"), "utf8").split("\n");
  return lines.slice(0, -1);
}
test.after(() => folder && rmSync(folder, { recursive: true }));

const compact = (g: Game, title = "T") =>
  "story\t" + JSON.stringify(JSON.parse(writeUnity(title, g, "r1").text));
const state = (g: Game, s: State, id: string) =>
  s.done.includes(id)
    ? "Completed"
    : s.failed?.includes(id)
      ? "Failed"
      : "Open";
/** What the app offers at this point, in the words of tests/unity/Play.cs. */
function shown(g: Game, s: State) {
  const l = g.lines.find((x) => x.id === s.at);
  const open = l?.choices.filter((c) => available(g, s, c)) ?? [];
  const auto = !!l?.choices.length && isAuto(l.choices[0], l);
  return [
    s.at || "-",
    l && (!l.choices.length || (auto && open.length)) ? "next" : "stop",
    auto ? "" : open.map((c) => c.id).join(","),
    ...g.variables.map((v) => s.values[v.id]),
    ...g.quests.map((q) => state(g, s, q.id)),
  ].join("|");
}
/** What the app tells about a step, in the same words. */
function events(g: Game, was: State, now: State, choice?: string) {
  const changed = g.variables.flatMap(({ id }) =>
    was.values[id] === now.values[id]
      ? []
      : [`changed ${id} ${was.values[id]} ${now.values[id]}`],
  );
  const became = (word: string) => (q: Game["quests"][number]) =>
    state(g, was, q.id) !== word && state(g, now, q.id) === word
      ? [word.toLowerCase() + " " + q.id]
      : [];
  return [
    ...(choice ? [`chose ${choice} of ${was.at}`] : []),
    ...changed,
    ...g.quests.flatMap(became("Completed")),
    ...g.quests.flatMap(became("Failed")),
  ];
}
/** 1E+21 and 1e21 are the same number. */
const numbers = (line: string) =>
  line.replace(/[^ |]+/g, (word) =>
    /^-?\d/.test(word) ? String(Number(word)) : word,
  );

test(
  "Unity: the same choices, numbers, quests and events as in the app",
  {
    skip,
  },
  () => {
    const commands: string[] = [],
      expected: string[] = [];
    const say = (command: string, ...lines: string[]) => {
      commands.push(command);
      expected.push(...lines);
    };
    let steps = 0;
    for (let seed = 1; seed <= 1500; seed++) {
      const g = gameWithHandoffs(seed),
        r = random(seed);
      say(compact(g));
      for (const l of startLines(g)) {
        let s = start(g, l.id);
        say("reset");
        if (!meets(s, l.requirements ?? [])) {
          say(
            "begin\t" + l.id,
            "no The requirements of this start are not met.",
            shown(g, { ...s, at: "" }),
          );
          continue;
        }
        say("begin\t" + l.id, "started " + l.id, "yes", shown(g, s));
        let saved: State | undefined;
        for (let turn = 0; turn < 12 && s.at; turn++) {
          const here = g.lines.find((x) => x.id === s.at)!;
          if (r.chance(0.1)) {
            // The game itself changes a value.
            const v = r.pick(g.variables).id,
              value = r.below(5) - 1;
            const values = { ...s.values, [v]: value };
            const now = {
              ...s,
              values,
              failed: g.quests.flatMap((q) =>
                s.failed?.includes(q.id) ||
                (!s.done.includes(q.id) &&
                  q.failure?.length &&
                  meets({ values }, q.failure))
                  ? [q.id]
                  : [],
              ),
            };
            say(
              `set\t${v}\t${value}`,
              ...events(g, s, now),
              "yes",
              shown(g, now),
            );
            s = now;
          }
          if (r.chance(0.1)) {
            saved = s;
            say("save");
          } else if (saved && r.chance(0.3)) {
            s = saved;
            say("load", "yes", shown(g, s));
            continue;
          }
          const closed = here.choices.find((c) => !available(g, s, c));
          if (closed)
            say(
              "choose\t" + closed.id,
              "no This choice is closed now.",
              shown(g, s),
            );
          const open = here.choices.filter((c) => available(g, s, c));
          if (!open.length) {
            if (here.choices.length) break;
            say(
              "continue",
              "ended " + here.id,
              "yes",
              shown(g, { ...s, at: "" }),
            );
            break;
          }
          const c = r.pick(open),
            now = advance(g, s, c);
          say(
            isAuto(c, here) ? "continue" : "choose\t" + c.id,
            ...events(g, s, now, c.id),
            c.target ? "started " + c.target : "ended " + here.id,
            "yes",
            shown(g, now),
          );
          s = now;
          steps++;
        }
      }
    }
    const lines = play(commands).map(numbers);
    for (const [i, line] of expected.entries())
      if (lines[i] !== numbers(line))
        assert.deepEqual(
          lines.slice(i - 5, i + 3),
          expected.slice(i - 5, i + 3),
        );
    assert.equal(lines.length, expected.length);
    assert.ok(steps > 2000, String(steps));
  },
);

const wav = (take: string) =>
  "data:audio/wav;base64," + btoa("RIFF    WAVEfmt " + take);
function story(): Game {
  const g = freshGame();
  g.variables = [
    {
      id: "v1",
      key: "coins",
      title: "Coins",
      kind: "Item",
      initial: 0.1,
      character: "",
    },
  ];
  g.quests = [
    {
      id: "q1",
      key: "lamp",
      title: "Lamp",
      objectives: "",
      requirements: "",
      rewards: "",
      dependencies: [],
      conditions: [],
      effects: [],
      failure: [{ variable: "v1", op: ">", value: 10 }],
    },
  ];
  g.schedule = [
    { id: "day", npc: "Mira", place: "Inn", from: 8, until: 18, line: "a" },
    { id: "night", npc: "Ivo", place: "Inn", from: 22, until: 6, line: "b" },
  ];
  g.speakers = [
    { id: "speaker:Mira", text: "Mira", translations: { el: "Μίρα" } },
  ];
  g.lines = [
    {
      ...line(""),
      id: "a",
      entry: " harbour ",
      trigger: "bell",
      speaker: "Mira",
      text: "Hello",
      audio: wav("a"),
      translations: { el: "Γεια", "pt-BR": "Oi", fr: " " },
      takes: {
        "": { script: "Hello", speaker: "Mira", seconds: 1.5 },
        el: { audio: wav("el"), script: "Γεια σου", speaker: "Mira" },
      },
      choices: [
        {
          ...choice(),
          id: "c",
          text: "Bye",
          target: "b",
          translations: { el: "Αντίο" },
        },
      ],
    },
    { ...line(""), id: "b", entry: "a", speaker: "Ivo", text: "Night" },
  ];
  return g;
}

test(
  "Unity: words, recordings, schedule, keys, saves and refused files",
  {
    skip,
  },
  async () => {
    const g = story();
    const { files } = await packEngine("T", g, "unity", readInline());
    const text = new TextDecoder().decode(files["Story/story.json"]);
    assert.deepEqual(Object.keys(files).sort(), [
      "Story/story.json",
      "Story/vo/a.default.wav",
      "Story/vo/a.el.wav",
    ]);
    const json = JSON.stringify(JSON.parse(text));
    const lines = play(
      [
        "story\t" + json,
        ...["", "el_GR", "pt-PT", "fr", "pt-BR"].map((x) => "words\t" + x),
        "present\tInn\t12",
        "present\tInn\t23.5",
        "present\tInn\t6",
        "begin\t",
        "begin\ta",
        "begin\tnowhere",
        "trigger\tbell",
        "trigger\t",
        "add\tcoins\t0.2",
        "quest\tlamp",
        "set\tv1\t11",
        "quest\tq1",
        "quest\tnone",
        "add\tnone\t1",
        'load\t{"format":1,"at":"gone","values":[{"id":"old","value":3},{"id":"v1","value":2}],"completed":["q1","q9"],"failed":[]}',
        'load\t{"format":2}',
        "load\t{",
        "load\t{}",
        "bad\t{}",
        "bad\t[1",
        'bad\t{"format":"script-orchard-unity","version":2}',
        "import",
        "example\t" + json,
      ],
      text,
    );
    assert.deepEqual(lines, [
      ..."Mira|Hello|vo/a.default.wav\n> Bye\nIvo|Night|-".split("\n"),
      ..."Μίρα|Γεια|vo/a.el.wav outdated\n> Αντίο\nIvo|Night|-".split("\n"),
      ..."Mira|Hello|vo/a.default.wav\n> Bye\nIvo|Night|-".split("\n"),
      ..."Mira|Hello|vo/a.default.wav\n> Bye\nIvo|Night|-".split("\n"),
      ..."Mira|Oi|-\n> Bye\nIvo|Night|-".split("\n"),
      "day",
      "night",
      "",
      "started a",
      "yes",
      "a|stop|c|0.1|Open",
      // The name of a start comes before the ID of another line.
      "started b",
      "yes",
      "b|next||0.1|Open",
      "no The story has no start nowhere.",
      "b|next||0.1|Open",
      "started a",
      "yes",
      "a|stop|c|0.1|Open",
      "no",
      "a|stop|c|0.1|Open",
      "changed v1 0.1 0.3",
      "yes",
      "Open",
      "changed v1 0.3 11",
      "failed q1",
      "yes",
      "a|stop|c|11|Failed",
      "Failed",
      "Unknown",
      "no",
      "yes",
      "-|stop||2|Completed",
      "no This saved game needs a newer version of StoryRunner.",
      "-|stop||2|Completed",
      "no This is not a saved game.",
      "-|stop||2|Completed",
      "no This is not a saved game.",
      "-|stop||2|Completed",
      "This is not a story that Script Orchard saved for Unity.",
      "no JSON",
      "This story needs a newer importer. Copy all files of the download into your project.",
      "can True",
      "Story/story.asset hello",
      "same asset",
      "no clip",
      "script-orchard-unity This is not a story that Script Orchard saved for Unity.",
      "warning Script Orchard: these recordings are not beside the story: vo/a.el.wav",
      "log Script Orchard: Story/story.asset has 2 lines.",
      "warning Script Orchard: these recordings are not beside the story: vo/a.default.wav, vo/a.el.wav",
      "log Script Orchard: Story/story.asset has 2 lines.",
      "Μίρα Γεια [Αντίο]",
      "Ivo Night [Next]",
      "",
      "played hello",
    ]);
  },
);

const signs = (seed: number) => {
  const g = freshGame(),
    r = random(seed);
  g.lines = Array.from({ length: 4 }, (_, i) => ({
    ...line(""),
    id: "l" + i + nasty(r, 3),
    speaker: nasty(r),
    text: nasty(r, 20),
    translations: { el: nasty(r, 20) },
    choices: [{ ...choice(), id: "c" + i + nasty(r, 3), text: nasty(r) }],
  }));
  return g;
};
test(
  "Unity: text made of special signs comes out as it went in",
  {
    skip,
  },
  () => {
    const commands: string[] = [],
      expected: string[] = [];
    const quoted = (text: string) =>
      text.replaceAll("\\", "\\\\").replaceAll("\n", "\\n");
    for (let seed = 1; seed <= 300; seed++) {
      const g = signs(seed);
      commands.push(compact(g, nasty(random(seed))), "words\tel");
      for (const l of g.lines)
        expected.push(
          quoted(
            l.speaker +
              "|" +
              (l.translations.el.trim() ? l.translations.el : l.text) +
              "|-",
          ),
          "> " + quoted(l.choices[0].text),
        );
    }
    assert.deepEqual(play(commands), expected);
  },
);

/** The classes of Story.cs: the name and type of each public field. */
function classes() {
  const code = readFileSync(join(root, "src/unity/Story.cs"), "utf8");
  return new Map(
    code
      .split(/^ {4}public class /m)
      .slice(1)
      .map((part) => [
        /^\w+/.exec(part)![0],
        new Map(
          [...part.matchAll(/^ {8}public (\w+)(\[\])? (\w+)( = .*)?;$/gm)].map(
            ([, type, list, name]) => [name, type + (list ?? "")],
          ),
        ),
      ]),
  );
}
test("Unity: every field of the file has one of its type in Story.cs", () => {
  const types = classes();
  const seen = new Set<string>();
  function check(value: unknown, type: string, at: string) {
    if (type.endsWith("[]")) {
      assert.ok(Array.isArray(value), at);
      for (const x of value) check(x, type.slice(0, -2), at);
    } else if (types.has(type)) {
      seen.add(type);
      const fields = types.get(type)!;
      const own = Object.keys(value as object);
      // The importer looks for the clips itself.
      const want = [...fields.keys()].filter((f) => f !== "clip");
      assert.deepEqual(own.sort(), want.sort(), at);
      for (const [key, part] of Object.entries(value as object))
        check(part, fields.get(key)!, at + "." + key);
    } else {
      const plain = {
        string: "string",
        bool: "boolean",
        double: "number",
        int: "number",
      };
      assert.equal(typeof value, plain[type as keyof typeof plain], at);
    }
  }
  const g = story();
  g.quests[0].steps = [
    { id: "s", title: "S", optional: false, conditions: [] },
  ];
  g.lines[0].sequence = [{ id: "t", at: 1, kind: "Camera", value: "x" }];
  g.lines[0].choices[0].effects = [{ variable: "v1", op: "add", value: 1 }];
  for (const game of [
    g,
    ...Array.from({ length: 50 }, (_, i) => gameWithHandoffs(i)),
  ])
    check(JSON.parse(writeUnity("T", game, "r").text), "Story", "story");
  assert.deepEqual([...seen].sort(), [...types.keys()].sort());
});

test("Unity: hidden signs and what the file leaves out are named", () => {
  const g = story();
  g.lines[0].text = "Hel\u0000lo\ud800\r\nyou";
  g.lines[1].id = "b\u0001";
  g.lines[0].choices[0].target = "b\u0001";
  g.schedule![1].line = "b\u0001";
  g.scenarios = [
    { id: "s", title: "Way out", start: "a", path: [], expected: "" },
  ];
  const { text, losses } = writeUnity("T\u0002", g, "r");
  const file = JSON.parse(text);
  assert.equal(file.title, "T");
  assert.equal(file.lines[0].text, "Hello\nyou");
  assert.equal(file.lines[1].id, "b_-" + hash("b\u0001"));
  assert.equal(file.lines[0].choices[0].target, file.lines[1].id);
  assert.deepEqual(losses, [
    {
      reason: "Hidden signs that games can’t read are removed from",
      items: ["Mira · Hello you"],
    },
    { reason: "Not in the files: saved tests", items: ["Way out"] },
  ]);
});

test("Unity: recordings keep their names, and odd ones are named first", async () => {
  const g = story();
  const read = readInline();
  const first = await packEngine("T", g, "unity", read);
  // Other lines, another order and another wording don't matter.
  g.lines.unshift({ ...line(""), id: "new", audio: wav("new") });
  g.lines[1].text = "Changed";
  const second = await packEngine("T", g, "unity", read);
  for (const [path, bytes] of Object.entries(first.files))
    if (path.includes("/vo/"))
      assert.deepEqual(second.files[path], bytes, path);
  assert.notEqual(first.revision, second.revision);
  assert.deepEqual(second.trouble, []);
  g.lines[0].audio = "data:audio/ogg;base64," + btoa("fLaC");
  g.lines[1].audio = "media:gone-gone";
  const { trouble, files } = await packEngine("T", g, "unity", read);
  assert.deepEqual(trouble, [
    {
      reason: "Left out, because these recordings can’t be read",
      items: ["Mira · “Changed”"],
    },
    {
      reason: "Unity can’t play these recordings. Convert them to WAV",
      items: ["Narration · “new”"],
    },
  ]);
  assert.ok(files["Story/vo/new.default.flac"]);
});

test("Unity: long games are written in little time, and an empty one too", () => {
  assert.equal(
    JSON.parse(writeUnity("", freshGame(), "").text).lines.length,
    0,
  );
  const g = freshGame();
  g.lines = Array.from({ length: 5000 }, (_, i) => ({
    ...line(""),
    id: "l" + i,
    speaker: "S" + (i % 50),
    text: "Text ".repeat(20),
    translations: { el: "Λέξεις ".repeat(20) },
    choices: [{ ...choice(), id: "c" + i, target: "l" + ((i + 1) % 5000) }],
  }));
  within(2000, "5,000 lines", () => writeUnity("T", g, "r"));
});
