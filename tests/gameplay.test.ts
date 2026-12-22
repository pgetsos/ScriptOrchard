import test from "node:test";
import assert from "node:assert/strict";
import { blank, outline, type Game } from "../shared/model.ts";
import { gameSchema, schema } from "../shared/schema.ts";
import {
  advance,
  available,
  choice,
  comparisons,
  continuity,
  dialogueCsv,
  entryIssues,
  freshGame,
  isAuto,
  keyProblem,
  line,
  meets,
  reasons,
  revisionOf,
  start,
  suggestKey,
  variableUsages,
  wording,
} from "../shared/game.ts";
import { reply } from "../shared/conversations.ts";
import { materialize } from "../shared/screenplay.ts";
import { impossible } from "../shared/graph.ts";
import { readiness } from "../shared/readiness.ts";
import { narrativeReport } from "../shared/narrative.ts";
import { review, sheet } from "../shared/production.ts";
import { BOM, parseCsv, plainCell, toCsv } from "../shared/csv.ts";
import { applyTranslations, planTranslations } from "../shared/localization.ts";
import { isHandoff } from "../src/author.ts";

// The bridge's sync script is plain JavaScript without type declarations.
const { checkGame }: { checkGame: (g: Game) => void } = await import(
  String("../sync-game.mjs")
);

function scene() {
  const p = blank();
  return { p, scene: outline(p)[0].scene.id };
}

test("CSV exports carry a byte order mark and parse back with quotes, line breaks and separators", () => {
  const out = toCsv([
    ["id", "text"],
    ["a", 'He said "hi",\r\nthen left'],
    ["b", "=SUM(A1)"],
  ]);
  assert.ok(out.startsWith(BOM));
  const rows = parseCsv(out);
  assert.deepEqual(rows[1], ["a", 'He said "hi",\r\nthen left']);
  assert.equal(rows[2][1], "'=SUM(A1)");
  assert.equal(plainCell(rows[2][1]), "=SUM(A1)");
  assert.equal(plainCell("'Tis"), "'Tis");
  // Regional spreadsheets save with semicolons and may drop the quotes.
  assert.deepEqual(parseCsv(BOM + "id;fr\nx;Bonjour, toi\n\n"), [
    ["id", "fr"],
    ["x", "Bonjour, toi"],
  ]);
  assert.deepEqual(parseCsv('a,"",c'), [["a", "", "c"]]);
  assert.throws(() => parseCsv('id,fr\nx,"open'), /unclosed quote/);
  assert.ok(sheet([], "").startsWith(BOM));
});

test("handoffs between NPC lines are stored as auto choices and recognised in older data", () => {
  const { p, scene: s } = scene();
  const g = (p.game = freshGame());
  const a = line(s);
  a.text = "Did you bring the key?";
  g.lines.push(a);
  const b = reply(g, a.id)!;
  const handoff = a.choices[0];
  assert.equal(handoff.auto, true);
  assert.equal(handoff.text, "");
  assert.ok(isAuto(handoff, a) && isHandoff(a, handoff));
  // Older projects used an unconditional "Continue" label.
  const legacy = { ...choice(), text: "Continue", target: b.id };
  assert.ok(isAuto(legacy, { choices: [legacy] }));
  assert.ok(!isAuto({ ...legacy, quest: "q" }, { choices: [legacy] }));
  assert.ok(!isAuto({ ...legacy, auto: false }, { choices: [legacy] }));
  // A second choice makes every choice on the line a player decision.
  a.choices.push({ ...choice(), text: "Ask again" });
  assert.ok(!isAuto(handoff, a) && !isHandoff(a, handoff));
  a.choices.pop();
  assert.ok(
    materialize(
      [
        { speaker: "Nell", text: "One", emotion: "", cues: [] },
        { speaker: "Ivo", text: "Two", emotion: "", cues: [] },
      ] as never,
      s,
      [],
    )[0].choices[0].auto,
  );
  // Handoffs need no wording: no CSV rows, no localization or review work.
  a.translations.fr = "Tu as la clé ?";
  b.text = "Which one?";
  const csv = dialogueCsv(g);
  assert.ok(!csv.includes(handoff.id));
  assert.deepEqual(
    wording(g).map((x) => x.id),
    [a.id, b.id],
  );
  const missing = readiness(p, g, undefined, "Connected").filter(
    (x) => x.area === "Translations",
  );
  assert.deepEqual(
    missing.map((x) => x.id),
    [a.id, b.id],
  );
  assert.equal(narrativeReport(g).production[1].pending, 2);
  // Taking a handoff writes no player response into the log.
  const next = advance(g, start(g, a.id), handoff);
  assert.equal(next.at, b.id);
  assert.ok(!next.log.some((x) => x.startsWith("›")));
  assert.equal(gameSchema.safeParse(g).success, true);
});

test("OR groups combine with AND conditions everywhere rules are checked", () => {
  const g = freshGame();
  g.variables.push(
    { id: "trust", title: "Trust", kind: "Number", initial: 0, character: "" },
    { id: "coins", title: "Coins", kind: "Item", initial: 5, character: "" },
  );
  const a = line(""),
    b = line("");
  g.lines.push(a, b);
  const c = {
    ...choice(),
    text: "Bribe or charm",
    target: b.id,
    conditions: [
      {
        any: [
          { variable: "trust", op: ">=" as const, value: 3 },
          { variable: "coins", op: ">=" as const, value: 5 },
        ],
      },
      { variable: "coins", op: "<" as const, value: 10 },
    ],
  };
  a.choices.push(c);
  const s = start(g, a.id);
  assert.ok(meets(s, c.conditions) && available(g, s, c));
  const poor = { ...s, values: { trust: 0, coins: 1 } };
  assert.ok(!available(g, poor, c));
  assert.match(reasons(g, poor, c).join(), /One of: Trust needs >= 3/);
  assert.equal(comparisons(c.conditions).length, 3);
  assert.ok(!impossible(c.conditions));
  assert.ok(
    impossible([
      { variable: "coins", op: "<", value: 2 },
      {
        any: [
          { variable: "coins", op: ">", value: 4 },
          { variable: "coins", op: "=", value: 3 },
        ],
      },
    ]),
  );
  assert.equal(gameSchema.safeParse(g).success, true);
  assert.equal(
    gameSchema.safeParse({
      ...g,
      quests: [],
      lines: [{ ...a, requirements: [{ any: [] }] }, b],
    }).success,
    false,
  );
  // A dangling variable inside a group is reported and blocks deletion.
  const p = blank();
  p.game = g;
  (c.conditions[0] as { any: { variable: string }[] }).any[0].variable = "gone";
  assert.match(continuity(p).join(), /unknown variable/);
  assert.match(
    readiness(p, g, undefined, "Connected")
      .map((x) => x.detail)
      .join(),
    /Unknown variable on Bribe or charm/,
  );
});

test("variable usages cover lines, choices, OR groups, quest rules, failure and steps", () => {
  const g = freshGame();
  g.variables.push({
    id: "v",
    title: "Fear",
    kind: "Number",
    initial: 0,
    character: "",
  });
  assert.deepEqual(variableUsages(g, "v"), []);
  const l = line("");
  l.speaker = "Nell";
  l.text = "Boo";
  l.requirements = [{ any: [{ variable: "v", op: ">", value: 1 }] }];
  g.lines.push(l);
  g.quests.push({
    id: "q",
    title: "Escape",
    objectives: "",
    requirements: "",
    rewards: "",
    dependencies: [],
    conditions: [],
    effects: [],
    failure: [{ variable: "v", op: ">=", value: 9 }],
    steps: [
      {
        id: "s",
        title: "Calm down",
        optional: false,
        conditions: [{ variable: "v", op: "<", value: 2 }],
      },
    ],
  });
  assert.deepEqual(variableUsages(g, "v"), [
    "Nell · Boo requirements",
    "Escape failure",
    "Escape · Calm down",
  ]);
});

test("code keys are optional, unique per kind and suggested from titles", () => {
  const g: Game = freshGame();
  g.variables.push(
    {
      id: "a",
      key: "trust",
      title: "Trust",
      kind: "Number",
      initial: 0,
      character: "",
    },
    { id: "b", title: "Trust", kind: "Number", initial: 0, character: "" },
  );
  g.quests.push({
    id: "q",
    key: "trust",
    title: "Trust",
    objectives: "",
    requirements: "",
    rewards: "",
    dependencies: [],
    conditions: [],
    effects: [],
  });
  // Variables and quests have separate key spaces.
  assert.equal(gameSchema.safeParse(g).success, true);
  assert.equal(suggestKey("Trust", g.variables, "b", "var"), "trust_2");
  assert.equal(
    suggestKey("Café crème!", g.variables, "b", "var"),
    "cafe_creme",
  );
  assert.equal(
    suggestKey("2nd visit", g.variables, "b", "var"),
    "var_2nd_visit",
  );
  assert.equal(
    suggestKey("Εμπιστοσύνη", g.variables, "b", "var"),
    "empistosyni",
  );
  assert.equal(suggestKey("信頼", g.variables, "b", "var"), "");
  assert.match(keyProblem(g.variables, "b", "trust"), /already uses/);
  assert.match(keyProblem(g.variables, "b", "Trust"), /lowercase/);
  assert.match(keyProblem(g.variables, "b", "a"), /already uses/);
  assert.equal(keyProblem(g.variables, "a", "trust"), "");
  g.variables[1].key = "trust";
  assert.equal(gameSchema.safeParse(g).success, false);
  g.variables[1].key = "Bad-Key";
  assert.equal(gameSchema.safeParse(g).success, false);
  g.variables[1].key = "a";
  assert.equal(gameSchema.safeParse(g).success, false);
  g.variables[1].key = "fear_2";
  const p = { ...blank(), game: g };
  assert.equal(schema.parse(p).game?.variables[1].key, "fear_2");
});

test("repeated or blank start names block export and sync with a clear reason", () => {
  const g = freshGame();
  const [a, b, c] = [line(""), line(""), line("")];
  a.entry = "Tavern door";
  b.entry = " Tavern door ";
  b.speaker = "Ivo";
  c.entry = "  ";
  g.lines.push(a, b, c);
  const issues = entryIssues(g);
  assert.deepEqual(
    issues.map((x) => x.line),
    [b.id, c.id],
  );
  assert.match(issues[0].message, /Tavern door/);
  assert.throws(() => checkGame(g), /Not synced\..*Tavern door/);
  assert.match(
    narrativeReport(g).references.join(),
    /Duplicate start · Tavern door/,
  );
  b.entry = "Cellar";
  c.entry = "";
  assert.deepEqual(entryIssues(g), []);
  assert.doesNotThrow(() => checkGame(g));
});

test("translated CSV imports by ID with a preview and keeps review state accurate", () => {
  const g = freshGame();
  const a = line(""),
    b = line(""),
    end = line("");
  a.speaker = "Nell";
  a.text = "Did you bring the key?";
  a.translations.fr = "As-tu la clé ?";
  a.translatedFrom = { fr: a.text };
  b.text = "- Which one?";
  end.text = "Goodbye";
  g.lines.push(a, b, end);
  a.choices.push({ ...choice(), auto: true, target: b.id });
  b.choices.push(
    { ...choice(), text: "The old one", target: end.id },
    { ...choice(), text: "Never mind", target: "" },
  );
  const exported = dialogueCsv(g);
  // toCsv guards formulas again when it writes the edited file.
  const rows = parseCsv(exported).map((row) => row.map(plainCell));
  const header = rows[0];
  assert.deepEqual(header.slice(-1), ["fr"]);
  const fr = header.length - 1;
  const byId = new Map(rows.slice(1).map((r) => [r[0], r]));
  byId.get(a.id)![fr] = "Tu as la clé ?";
  byId.get(b.id)![fr] = "- Laquelle ?";
  byId.get(b.choices[0].id)![fr] = "La vieille";
  // Translator worked from older wording of the ending.
  byId.get(end.id)![5] = "Bye";
  byId.get(end.id)![fr] = "Salut";
  const edited =
    toCsv([
      header,
      ...byId.values(),
      ["missing-id", ...header.slice(1).map(() => "")],
    ]) +
    "\r\n" +
    a.choices[0].id;
  const plan = planTranslations(g, edited);
  assert.deepEqual(plan.languages, ["fr"]);
  assert.deepEqual(
    plan.changes.map((c) => [c.id, c.kind, c.after]),
    [
      [a.id, "changed", "Tu as la clé ?"],
      [b.id, "new", "- Laquelle ?"],
      [b.choices[0].id, "new", "La vieille"],
      [end.id, "new", "Salut"],
    ],
  );
  assert.deepEqual(plan.unknown, ["missing-id"]);
  assert.equal(plan.skipped, 1);
  assert.ok(plan.changes.find((c) => c.id === end.id)!.outdated);
  // Nothing changes until the plan is applied.
  assert.equal(b.translations.fr, undefined);
  assert.equal(applyTranslations(g, plan), 4);
  assert.equal(b.translations.fr, "- Laquelle ?");
  assert.equal(b.translatedFrom?.fr, b.text);
  assert.equal(end.translatedFrom?.fr, "Bye");
  assert.equal(review(b.choices[0], "fr"), "Review");
  assert.equal(a.choices[0].translations.fr, undefined);
  // Re-importing the same file finds nothing new.
  const again = planTranslations(g, edited);
  assert.equal(again.changes.length, 0);
  assert.equal(again.unchanged, 4);
  // A translation edited after the preview is kept.
  const stale = planTranslations(g, "id;fr\n" + b.id + ";Laquelle donc ?");
  b.translations.fr = "Edited meanwhile";
  assert.equal(applyTranslations(g, stale), 0);
  assert.equal(b.translations.fr, "Edited meanwhile");
  assert.throws(() => planTranslations(g, "speaker,fr\nNell,x"), /id column/);
  assert.throws(() => planTranslations(g, "id,notes\nx,y"), /language column/);
});

test("export revision is a stable content hash", () => {
  const g = freshGame();
  g.lines.push({ ...line(""), id: "a" });
  const first = revisionOf(g);
  assert.match(first, /^[0-9a-f]{8}$/);
  assert.equal(revisionOf(structuredClone(g)), first);
  g.lines[0].text = "Changed";
  assert.notEqual(revisionOf(g), first);
});
