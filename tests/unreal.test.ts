import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { packEngine } from "../shared/engines/packs.ts";
import { unrealTables, writeUnreal } from "../shared/engines/unreal.ts";
import {
  advance,
  available,
  choice,
  freshGame,
  isAuto,
  line,
  meets,
  start,
} from "../shared/game.ts";
import type { Game } from "../shared/model.ts";
import { packGame } from "../shared/gameFile.ts";
import { startLines } from "../shared/story.ts";
import { readInline } from "../shared/voice.ts";
import { nasty, within } from "./hostileFiles.ts";
import { random } from "./random.ts";
import { gameWithHandoffs } from "./randomGame.ts";

const root = fileURLToPath(new URL("..", import.meta.url));
type Tables = ReturnType<typeof unrealTables>["tables"];
type Rule = Tables["Lines"][number]["Requirements"];
type Quest = Tables["Quests"][number];
type Choice = Tables["Lines"][number]["Choices"][number];

/** The rules as src/unreal/README.txt tells them, for a game that reads the tables. */
class Reader {
  values: Map<string, number>;
  done = new Set<string>();
  failed = new Set<string>();
  at = "";
  readonly t: Tables;
  constructor(t: Tables) {
    this.t = t;
    this.values = new Map(t.Variables.map((v) => [v.Name, v.Initial]));
    this.fail();
  }
  fail() {
    for (const q of this.t.Quests)
      if (
        !this.done.has(q.Name) &&
        q.Failure.length &&
        this.holds(q.Failure, this.values)
      )
        this.failed.add(q.Name);
  }
  holds(rules: Rule, values: Map<string, number>) {
    return rules.every((rule) =>
      rule.Any.some(({ Variable, Op, Value }) => {
        const now = values.get(Variable);
        if (now === undefined) return false;
        const same = Math.abs(now - Value) < 1e-9;
        return Op === "="
          ? same
          : Op === "!="
            ? !same
            : same
              ? Op === ">=" || Op === "<="
              : Op.startsWith(">")
                ? now > Value
                : now < Value;
      }),
    );
  }
  line(name: string) {
    return this.t.Lines.find((l) => l.Name === name);
  }
  quest(name: string) {
    return this.t.Quests.find((q) => q.Name === name);
  }
  canComplete(q?: Quest) {
    return (
      !!q &&
      !this.done.has(q.Name) &&
      !this.failed.has(q.Name) &&
      !(q.Failure.length && this.holds(q.Failure, this.values)) &&
      q.Dependencies.every((d) => this.done.has(d)) &&
      q.Steps.every(
        (s) => s.Optional || this.holds(s.Conditions, this.values),
      ) &&
      this.holds(q.Conditions, this.values)
    );
  }
  after(c: Choice) {
    const values = new Map(this.values);
    for (const e of [...c.Effects, ...(this.quest(c.Quest)?.Effects ?? [])]) {
      if (!values.has(e.Variable)) return;
      values.set(
        e.Variable,
        e.Op === "add" ? values.get(e.Variable)! + e.Value : e.Value,
      );
    }
    return values;
  }
  open() {
    const here = this.line(this.at)!;
    return here.Choices.filter((c) => {
      const values = this.after(c);
      return (
        this.holds(here.Requirements, this.values) &&
        this.holds(c.Conditions, this.values) &&
        (!c.Target || this.line(c.Target)) &&
        (!c.Quest || this.canComplete(this.quest(c.Quest))) &&
        values &&
        this.holds(this.line(c.Target)?.Requirements ?? [], values)
      );
    });
  }
  take(c: Choice) {
    this.values = this.after(c)!;
    if (c.Quest) this.done.add(c.Quest);
    this.fail();
    this.at = c.Target;
  }
}

test("Unreal: the rules in the README give the same choices and numbers as the app", () => {
  let steps = 0;
  for (let seed = 1; seed <= 1500; seed++) {
    const g = gameWithHandoffs(seed),
      { tables } = unrealTables(g),
      r = random(seed);
    for (const l of startLines(g)) {
      let s = start(g, l.id);
      const reader = new Reader(tables);
      const row = tables.Lines[g.lines.indexOf(l)];
      assert.equal(
        reader.holds(row.Requirements, reader.values),
        meets(s, l.requirements ?? []),
      );
      if (!meets(s, l.requirements ?? [])) continue;
      reader.at = row.Name;
      for (let turn = 0; turn < 12 && s.at; turn++) {
        const say = `Game ${seed}, step ${turn}`;
        const here = g.lines.find((x) => x.id === s.at)!;
        const open = here.choices.filter((c) => available(g, s, c));
        const offered = reader.open();
        assert.deepEqual(
          offered.map((c) => [c.Id, c.Auto]),
          open.map((c) => [c.id, isAuto(c, here)]),
          say,
        );
        for (const v of g.variables)
          assert.ok(Math.abs(reader.values.get(v.id)! - s.values[v.id]) < 1e-9);
        assert.deepEqual([...reader.done].sort(), [...s.done].sort(), say);
        assert.deepEqual([...reader.failed].sort(), [...s.failed!].sort(), say);
        if (!open.length) break;
        const n = r.below(open.length);
        s = advance(g, s, open[n]);
        reader.take(offered[n]);
        steps++;
      }
    }
  }
  assert.ok(steps > 2000, String(steps));
});

/** The structs of the header: the name and type of each property. */
function structs() {
  const code = readFileSync(
    join(root, "src/unreal/ScriptOrchardTables.h"),
    "utf8",
  );
  const found = new Map<string, Map<string, string>>();
  for (const part of code
    .split(/^USTRUCT\(BlueprintType\)\nstruct /m)
    .slice(1)) {
    const fields = [
      ...part.matchAll(
        /^\tUPROPERTY\(EditAnywhere, BlueprintReadOnly, Category = "Script Orchard"(?:, meta = \(MultiLine = true\))?\)\n\t([\w<>]+) (\w+)(?: = [\w.]+)?;$/gm,
      ),
    ].map(([, type, name]) => [name, type] as const);
    // Nothing in the struct was written in a way that this didn't see.
    assert.equal(part.split(";\n").length - 2, fields.length, part);
    found.set(/^\w+/.exec(part)![0], new Map(fields));
  }
  return found;
}
const rows: Record<keyof Tables, string> = {
  Lines: "FScriptOrchardLine",
  Translations: "FScriptOrchardTranslation",
  Variables: "FScriptOrchardVariable",
  Quests: "FScriptOrchardQuest",
  Schedule: "FScriptOrchardSlot",
};
const simple = /^[A-Za-z0-9_.-]{1,250}$/;
function checkTables(tables: Tables, types: ReturnType<typeof structs>) {
  const seen = new Set<string>();
  function check(value: unknown, type: string, at: string) {
    const list = /^TArray<(\w+)>$/.exec(type);
    if (list) {
      assert.ok(Array.isArray(value), at);
      for (const x of value) check(x, list[1], at);
    } else if (types.has(type)) {
      seen.add(type);
      const fields = types.get(type)!;
      assert.deepEqual(Object.keys(value as object), [...fields.keys()], at);
      for (const [key, part] of Object.entries(value as object))
        check(part, fields.get(key)!, at + "." + key);
    } else if (type === "double") assert.equal(typeof value, "number", at);
    else if (type === "bool") assert.equal(typeof value, "boolean", at);
    else {
      assert.equal(typeof value, "string", at);
      if (type === "FName" && value) assert.match(value as string, simple, at);
      if (type.startsWith("TSoftObjectPtr") && value)
        assert.match(
          value as string,
          /^\/Game\/ScriptOrchard\/Voice\/(VO_[\w-]+)\.\1$/,
        );
      if (type !== "FString")
        assert.ok(["FName", "TSoftObjectPtr<USoundBase>"].includes(type), type);
    }
  }
  for (const [table, list] of Object.entries(tables)) {
    const names = new Set<string>();
    for (const { Name, ...row } of list) {
      assert.match(Name, simple);
      // Unreal takes "A" and "a" for one name, and "None" for no name.
      assert.ok(
        !names.has(Name.toLowerCase()) && Name.toLowerCase() !== "none",
        Name,
      );
      names.add(Name.toLowerCase());
      check(row, rows[table as keyof Tables], table);
    }
  }
  return seen;
}

const wav = (take: string, bits = 16) => {
  const bytes = new Uint8Array(48);
  const view = new DataView(bytes.buffer);
  bytes.set(new TextEncoder().encode("RIFF    WAVEfmt "));
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint16(34, bits, true);
  bytes.set(new TextEncoder().encode(take).slice(0, 8), 40);
  return "data:audio/wav;base64," + Buffer.from(bytes).toString("base64");
};
function story(): Game {
  const g = freshGame();
  g.variables = [
    {
      id: "v1",
      key: "coins",
      title: "Coins",
      kind: "Item",
      initial: 3,
      character: "",
    },
    {
      id: "v2",
      key: "none",
      title: "Nothing",
      kind: "Flag",
      initial: 0,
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
      dependencies: ["gone"],
      steps: [
        {
          id: "s",
          title: "Ask",
          optional: true,
          conditions: [{ variable: "v2", op: "=", value: 0 }],
        },
      ],
      conditions: [],
      effects: [{ variable: "v1", op: "add", value: 1 }],
      failure: [],
    },
  ];
  g.schedule = [
    { id: "day", npc: "Mira", place: "Inn", from: 8, until: 18, line: "A" },
  ];
  g.speakers = [
    {
      id: "speaker:Mira",
      text: "Mira",
      translations: { el: "Μίρα", fr: "Mirelle" },
    },
  ];
  g.lines = [
    {
      ...line(""),
      id: "a",
      entry: "harbour",
      speaker: "Mira",
      text: 'NSLOCTEXT("x", "y", "z")',
      audio: wav("a"),
      sequence: [{ id: "t", at: 1.5, kind: "Camera", value: "near" }],
      translations: { el: "Γεια" },
      takes: { el: { audio: wav("el", 24) } },
      choices: [
        {
          ...choice(),
          id: "c",
          text: "Bye",
          target: "A",
          quest: "q1",
          translations: { el: "Αντίο" },
        },
        { ...choice(), id: "d", text: "Lost", target: "nowhere" },
      ],
    },
    { ...line(""), id: "A", speaker: "Ivo", text: "Night" },
  ];
  return g;
}

test("Unreal: each table fits its struct, and names are simple and used once", async () => {
  const types = structs();
  const seen = checkTables(
    unrealTables((await packGame("T", story(), readInline())).game).tables,
    types,
  );
  assert.deepEqual([...seen].sort(), [...types.keys()].sort());
  for (let seed = 1; seed <= 300; seed++) {
    const r = random(seed),
      g = gameWithHandoffs(seed);
    checkTables(unrealTables(g).tables, types);
    // Strange IDs, as other programs could write them.
    const strange = structuredClone(g);
    const ids = new Map<string, string>();
    for (const x of strange.lines.flatMap((l) => [l, ...l.choices])) {
      const id = nasty(r, 4) + ids.size;
      ids.set(x.id, id);
      x.id = id;
      x.translations = { el: nasty(r), [nasty(r, 2)]: nasty(r) };
    }
    for (const l of strange.lines)
      for (const c of l.choices) c.target = ids.get(c.target) ?? c.target;
    const { tables } = unrealTables(strange);
    checkTables(tables, types);
    const names = new Set(tables.Lines.map((l) => l.Name));
    for (const [i, l] of strange.lines.entries())
      for (const [n, c] of l.choices.entries()) {
        const { Target } = tables.Lines[i].Choices[n];
        const at = strange.lines.findIndex((x) => x.id === c.target);
        if (at >= 0) assert.equal(Target, tables.Lines[at].Name);
        else assert.equal(names.has(Target), false);
      }
  }
});

test("Unreal: words, languages and links are in the right rows", async () => {
  const g = story();
  const { files, trouble } = await packEngine("T", g, "unreal", readInline());
  const table = (name: string) =>
    JSON.parse(
      new TextDecoder().decode(files[`Tables/DT_ScriptOrchard${name}.json`]),
    );
  assert.deepEqual(Object.keys(files).sort(), [
    "Tables/DT_ScriptOrchardLines.json",
    "Tables/DT_ScriptOrchardQuests.json",
    "Tables/DT_ScriptOrchardSchedule.json",
    "Tables/DT_ScriptOrchardTranslations.json",
    "Tables/DT_ScriptOrchardVariables.json",
    "Voice/VO_a_default.wav",
    "Voice/VO_a_el.wav",
  ]);
  const [first, second] = table("Lines");
  assert.equal(first.Text, 'NSLOCTEXT("x", "y", "z")');
  assert.equal(
    first.Voice,
    "/Game/ScriptOrchard/Voice/VO_a_default.VO_a_default",
  );
  assert.equal(first.Choices[0].Target, second.Name);
  assert.match(first.Choices[1].Target, /^missing-/);
  assert.equal(table("Schedule")[0].Line, second.Name);
  assert.match(table("Quests")[0].Dependencies[0], /^missing-/);
  const translations = table("Translations").map((x: any) => [
    x.Name,
    x.Of,
    x.Speaker,
    x.Text,
    x.Voice.replace(/.*\./, ""),
  ]);
  assert.deepEqual(translations, [
    ["el.a", "a", "Μίρα", "Γεια", "VO_a_el"],
    ["fr.a", "a", "Mirelle", 'NSLOCTEXT("x", "y", "z")', "VO_a_default"],
    ["el.c", "c", "", "Αντίο", ""],
  ]);
  assert.deepEqual(trouble, [
    {
      reason:
        "Unreal may refuse these recordings. If it does, convert them to WAV with 16 bits",
      items: ['Mira · “NSLOCTEXT("x", "y", "z")” (el)'],
    },
  ]);
  const { losses } = writeUnreal(g);
  assert.deepEqual(
    losses.map((l) => [l.reason, l.items.map((x) => x.replace(/-\w+$/, "-…"))]),
    [
      [
        "Written differently, because names in Unreal are simple",
        ["Nothing is none-…", "A is A-…"],
      ],
    ],
  );
});

test("Unreal: long games are written in little time, and an empty one too", () => {
  assert.deepEqual(writeUnreal(freshGame()), { files: {}, losses: [] });
  const g = freshGame();
  g.lines = Array.from({ length: 5000 }, (_, i) => ({
    ...line(""),
    id: "L" + i,
    speaker: "S" + (i % 50),
    text: "Text ".repeat(20),
    translations: { el: "Λέξεις ".repeat(20) },
    choices: [{ ...choice(), id: "c" + i, target: "L" + ((i + 1) % 5000) }],
  }));
  within(2000, "5,000 lines", () => writeUnreal(g));
});

const compiler = ["g++", "clang++"].find(
  (name) => !spawnSync(name, ["--version"], { stdio: "ignore" }).error,
);
test(
  "Unreal: the header is C++ that a compiler accepts",
  {
    skip: compiler ? false : "needs g++ or clang++ on the PATH",
  },
  () => {
    const folder = mkdtempSync(join(tmpdir(), "orchard-unreal-"));
    try {
      const here = join(root, "tests/unreal");
      const program = join(folder, "check");
      const built = spawnSync(
        compiler!,
        [
          "-std=c++20",
          "-Wall",
          "-Wextra",
          "-Werror",
          "-I" + here,
          join(here, "Check.cpp"),
          "-o",
          program,
        ],
        { encoding: "utf8" },
      );
      assert.equal(built.status, 0, built.stderr);
      assert.equal(spawnSync(program).status, 0);
    } finally {
      rmSync(folder, { recursive: true });
    }
  },
);

test("Unreal: each recording has a name of its own, whatever the IDs", async () => {
  for (let seed = 1; seed <= 200; seed++) {
    const r = random(seed),
      g = freshGame();
    const ids = new Set<string>(),
      codes = new Set<string>();
    while (ids.size < 6)
      ids.add(r.pick(["a", "A", "a_el", "a.el", nasty(r, 2)]));
    while (codes.size < 4)
      codes.add(r.pick(["el", "EL", "el_default", "default", nasty(r, 2)]));
    let takes = 0;
    g.lines = [...ids].map((id) => ({
      ...line(""),
      id,
      audio: wav(String(takes++)),
      takes: Object.fromEntries(
        [...codes].map((code) => [code, { audio: wav(String(takes++)) }]),
      ),
    }));
    const { files } = await packEngine("T", g, "unreal", readInline());
    const names = Object.keys(files).filter((name) =>
      name.startsWith("Voice/"),
    );
    assert.equal(names.length, takes, String(seed));
    assert.equal(new Set(names.map((x) => x.toLowerCase())).size, takes);
    for (const name of names) assert.match(name, /^Voice\/VO_[\w-]+\.wav$/);
  }
});
