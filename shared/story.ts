// The rules of a game in a compact form for the narrative checks. Playing
// itself uses game.ts; tests compare the two on thousands of random games.
import type { Choice, Comparison, Condition, Game, Line } from "./model.ts";
import { applied, holds } from "./game.ts";

/** A comparison with the position of its variable, or -1 if it is missing. */
export type Test = { v: number; op: Comparison["op"]; value: number };
/** Holds when one of its tests holds. A list of rules must hold completely. */
export type Rule = Test[];
export type Change = { v: number; op: "set" | "add"; value: number };
export type Edge = {
  line: number;
  /** Position among the choices of the line. */
  at: number;
  /** The next line, or -1 at the end of the conversation. */
  target: number;
  /** A link to something missing. The game never offers this choice. */
  broken: boolean;
  rules: Rule[];
  /** The quest it completes, or -1. */
  quest: number;
  changes: Change[];
};
export type QuestRules = { failure: Rule[]; dependencies: number[] };
export const OPEN = 0,
  DONE = 1,
  FAILED = 2;
export type World = { values: number[]; quests: number[] };
export type Story = {
  game: Game;
  /** Requirements of each line. */
  gates: Rule[][];
  edges: Edge[][];
  quests: QuestRules[];
  initial: World;
  /** Lines the game can start: named starts, events and scheduled lines. */
  starts: number[];
  /**
   * The first line when nothing has a start name, or -1. It begins the game,
   * so it only ever starts with the initial values.
   */
  opening: number;
  /** Variables whose value can matter to the story. */
  tested: Set<number>;
  /** Quests whose progress can matter. */
  tracked: Set<number>;
};

export function namedStarts(g: Game): Line[] {
  const named = g.lines.filter((l) => l.entry?.trim());
  return named.length ? named : g.lines.slice(0, 1);
}
/** Named starts, or the first line without any, events and scheduled lines. */
export function startLines(g: Game): Line[] {
  const scheduled = new Set((g.schedule ?? []).map((x) => x.line));
  const starts = new Set(namedStarts(g));
  return g.lines.filter(
    (l) => starts.has(l) || l.trigger?.trim() || scheduled.has(l.id),
  );
}

export function compile(g: Game): Story {
  const lineAt = new Map(g.lines.map((l, i) => [l.id, i]));
  const variableAt = new Map(g.variables.map((v, i) => [v.id, i]));
  const questAt = new Map(g.quests.map((q, i) => [q.id, i]));
  const test = (c: Comparison): Test => ({
    v: variableAt.get(c.variable) ?? -1,
    op: c.op,
    value: c.value,
  });
  const rules = (list: Condition[] = []): Rule[] =>
    list.map((c) => ("any" in c ? c.any.map(test) : [test(c)]));
  const quests = g.quests.map((q) => ({
    failure: rules(q.failure),
    dependencies: q.dependencies.map((id) => questAt.get(id) ?? -1),
  }));
  /** One change for each variable, as all effects of a choice come at once. */
  function changes(effects: Choice["effects"]) {
    const all = new Map<number, Change>();
    for (const e of effects) {
      const v = variableAt.get(e.variable)!;
      const before = all.get(v);
      all.set(
        v,
        before && e.op === "add"
          ? { ...before, value: applied(before.value, e) }
          : { v, op: e.op, value: e.value },
      );
    }
    return [...all.values()].filter((c) => c.op === "set" || c.value);
  }
  const gates = g.lines.map((l) => rules(l.requirements));
  const edges = g.lines.map((l, line) =>
    l.choices.map((c, at): Edge => {
      const quest = c.quest ? (questAt.get(c.quest) ?? -2) : -1;
      const target = c.target ? (lineAt.get(c.target) ?? -2) : -1;
      const q = g.quests[quest];
      const effects = [...c.effects, ...(q?.effects ?? [])];
      const broken =
        quest === -2 ||
        target === -2 ||
        effects.some((e) => !variableAt.has(e.variable));
      return {
        line,
        at,
        target,
        broken,
        quest,
        rules: [
          ...rules(c.conditions),
          ...rules(q?.conditions),
          ...(q?.steps ?? [])
            .filter((s) => !s.optional)
            .flatMap((s) => rules(s.conditions)),
        ],
        changes: broken ? [] : changes(effects),
      };
    }),
  );
  const tracked = new Set<number>();
  for (const e of edges.flat())
    if (!e.broken && e.quest >= 0) tracked.add(e.quest);
  for (const q of tracked)
    for (const d of quests[q].dependencies) if (d >= 0) tracked.add(d);
  const tested = new Set<number>();
  const see = (list: Rule[]) => {
    for (const rule of list)
      for (const t of rule) if (t.v >= 0) tested.add(t.v);
  };
  gates.forEach(see);
  for (const e of edges.flat()) if (!e.broken) see(e.rules);
  for (const q of tracked) see(quests[q].failure);
  const values = g.variables.map((v) => v.initial);
  return {
    game: g,
    gates,
    edges,
    quests,
    initial: {
      values,
      quests: quests.map((q) => (fails(q, values) ? FAILED : OPEN)),
    },
    starts: startLines(g).map((l) => lineAt.get(l.id)!),
    opening:
      g.lines.some((l) => l.entry?.trim()) ||
      g.lines[0]?.trigger?.trim() ||
      g.schedule?.some((x) => x.line === g.lines[0]?.id)
        ? -1
        : 0,
    tested,
    tracked,
  };
}

export const met = (rules: Rule[], values: number[]) =>
  rules.every((rule) =>
    rule.some((t) => t.v >= 0 && holds(values[t.v], t.op, t.value)),
  );
export const fails = (q: QuestRules, values: number[]) =>
  q.failure.length > 0 && met(q.failure, values);

/** The world after a choice, or nothing when the game does not offer it. */
export function follow(s: Story, w: World, e: Edge): World | undefined {
  if (e.broken || !met(e.rules, w.values)) return;
  if (e.quest >= 0) {
    const q = s.quests[e.quest];
    if (
      w.quests[e.quest] !== OPEN ||
      fails(q, w.values) ||
      q.dependencies.some((d) => w.quests[d] !== DONE)
    )
      return;
  }
  let values = w.values;
  if (e.changes.length) {
    values = values.slice();
    for (const c of e.changes) values[c.v] = applied(values[c.v], c);
  }
  if (e.target >= 0 && !met(s.gates[e.target], values)) return;
  let quests = w.quests;
  const update = (q: number, status: number) => {
    if (quests === w.quests) quests = quests.slice();
    quests[q] = status;
  };
  if (e.quest >= 0) update(e.quest, DONE);
  for (const q of s.tracked)
    if (quests[q] === OPEN && fails(s.quests[q], values)) update(q, FAILED);
  return { values, quests };
}
