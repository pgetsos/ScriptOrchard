// What Ink, Yarn and Twine files have in common: names that code can use, the
// rules of each choice as one test, and a list of what a format can't hold.
import { holds, isAuto } from "../game.ts";
import { toLatin } from "../letters.ts";
import type { Game, Line } from "../model.ts";
import { compile, DONE, OPEN, type Rule } from "../story.ts";
import { plain } from "../translation/units.ts";
import { english, message, type Message, type Say } from "../message.ts";
import { hash } from "../voice.ts";

export type Test = {
  name: string;
  op: "=" | "!=" | ">" | "<" | ">=" | "<=";
  value: number;
  /** The variable only ever holds whole numbers. */
  whole: boolean;
};
export type Expr =
  boolean | Test | { all: Expr[] } | { any: Expr[] } | { not: Expr };
export type Step =
  | { name: string; op: "set" | "add"; value: number }
  /** Marks a quest as failed when its failure rules hold now. */
  | { name: string; fail: Expr };
export type Option = {
  id: string;
  text: string;
  auto: boolean;
  when: Expr;
  steps: Step[];
  /** The name of the next part, or "" at the end. */
  target: string;
  /** Notes of the writer, one fact each. */
  notes: string[];
};
export type Part = {
  name: string;
  line: Line;
  /** The text, one item for each paragraph. */
  text: string[];
  /** What must hold before a conversation starts here. */
  needs: Expr;
  options: Option[];
  notes: string[];
};
export type Plan = {
  title: string;
  variables: { name: string; title: string; initial: number }[];
  quests: { name: string; initial: number; notes: string[] }[];
  /** Named starts first: the first of all opens the story. */
  starts: { name: string; label: string }[];
  /** World events lead to the first of their lines that may start. */
  events: { name: string; label: string; ways: { when: Expr; to: string }[] }[];
  schedule: string[];
  parts: Part[];
  losses: Losses;
};
export type Loss = { reason: string; items: string[] };
/** Collects what a file can't hold, by name. No file has these texts in it. */
export class Losses {
  private found = new Map<string, string[]>();
  readonly say: Say;
  constructor(say: Say = english) {
    this.say = say;
  }
  add(message: Message, item: string) {
    const reason = this.say(message);
    const items = this.found.get(reason);
    if (items) items.push(item);
    else this.found.set(reason, [item]);
  }
  list(): Loss[] {
    return [...this.found].map(([reason, items]) => ({ reason, items }));
  }
}
const oneLine = (text: string) => plain(text).replace(/\s+/g, " ").trim();
const clip = (text: string, most = 60) =>
  text.length > most ? text.slice(0, most).trimEnd() + "…" : text;
/** A line in a list of losses. */
export const lineLabel = (l: Line, say: Say) =>
  clip(oneLine(l.speaker) || say(message("Narration"))) +
  " · " +
  (clip(oneLine(l.text)) || l.id);

const all = (list: Expr[]): Expr => {
  const rest = list.filter((x) => x !== true);
  if (rest.includes(false)) return false;
  return !rest.length ? true : rest.length === 1 ? rest[0] : { all: rest };
};
const any = (list: Expr[]): Expr => {
  const rest = list.filter((x) => x !== false);
  if (rest.includes(true)) return true;
  return !rest.length ? false : rest.length === 1 ? rest[0] : { any: rest };
};
const not = (x: Expr): Expr => (typeof x === "boolean" ? !x : { not: x });

/** Gives out names in plain Latin letters, each one once. */
function naming(reserved: string[]) {
  const used = new Set(reserved);
  // Thousands of lines can ask for the same name.
  const next = new Map<string, number>();
  return (wanted: string, fallback: string) => {
    let base = toLatin(wanted)
      .replace(/[^a-z0-9]+/g, "_")
      .slice(0, 48)
      .replace(/^_+|_+$/g, "");
    if (!/^[a-z]/.test(base)) base = base ? fallback + "_" + base : fallback;
    let name = base,
      n = next.get(base) ?? 2;
    for (; used.has(name); n++) name = base + "_" + n;
    next.set(base, n);
    used.add(name);
    return name;
  };
}
// Words of the three languages that can't be names, and names that stories
// use for themselves.
const reserved =
  "and or not mod has hasnt true false null else elseif endif if function return temp ref once cycle shuffle stopping done end to as is eq neq gt gte lt lte xor set declare jump detour stop call local when enum case endenum string number bool var const list include external start story_variables conversation_end storyinit storydata storytitle".split(
    " ",
  );

/** Sentences about production and the desk, which no player sees. */
function lineNotes(l: Line) {
  const fact = (name: string, value?: string) =>
    value && oneLine(value) ? [name + ": " + oneLine(value)] : [];
  return [
    ...(l.kind === "Dialogue" ? [] : fact("kind", l.kind)),
    ...fact("emotion", l.emotion),
    ...fact("direction", l.direction),
    ...fact("animation", l.animation),
    ...fact("cue", l.cue),
    ...(l.sequence ?? []).flatMap((s) =>
      fact("at " + s.at + " " + (oneLine(s.kind) || "cue"), s.value || "-"),
    ),
  ];
}

export function planOf(title: string, g: Game, say?: Say): Plan {
  const story = compile(g);
  const losses = new Losses(say);
  const name = naming(reserved);
  // Code asks for variables and starts, so they choose their names first.
  const steady = message(
    "Written differently, because names in this format are simple",
  );
  const renamed = (was: string, now: string) => {
    if (was !== now)
      losses.add(
        steady,
        losses.say(message("{name} is {now}", { name: clip(was), now })),
      );
    return now;
  };
  const variables = g.variables.map((v) => ({
    name: renamed(
      v.key || oneLine(v.title) || v.id,
      name(v.key || v.title, "value"),
    ),
    title: oneLine(v.title),
    initial: v.initial,
  }));
  const quests = g.quests.map((q, i) => ({
    name: name("quest " + (q.key || q.title), "quest"),
    initial: story.initial.quests[i],
    notes: [
      oneLine(q.title),
      ...(["objectives", "requirements", "rewards"] as const).flatMap((k) =>
        oneLine(q[k]) ? [k + ": " + oneLine(q[k])] : [],
      ),
      ...(q.steps ?? []).map(
        (s) => "step: " + oneLine(s.title) + (s.optional ? " (optional)" : ""),
      ),
    ].filter(Boolean),
  }));
  const named = new Map<Line, string>();
  for (const l of g.lines)
    if (l.entry?.trim())
      named.set(l, renamed(oneLine(l.entry), name(l.entry, "start")));
  const events = new Map<string, Line[]>();
  for (const l of g.lines) {
    const event = l.trigger?.trim();
    if (event) events.set(event, [...(events.get(event) ?? []), l]);
  }
  const eventNames = [...events.keys()].map((event) =>
    name("event " + event, "event"),
  );
  for (const l of g.lines)
    if (!named.has(l))
      named.set(
        l,
        name(clipWord(l.speaker || "line") + " " + hash(l.id), "line"),
      );
  const partNames = g.lines.map((l) => named.get(l)!);
  const places = new Map(g.lines.map((l, i) => [l.id, i]));

  const whole = variables.map((v) => Number.isInteger(v.initial));
  for (const { changes } of story.edges.flat())
    for (const c of changes) if (!Number.isInteger(c.value)) whole[c.v] = false;
  type Change = (typeof story.edges)[number][number]["changes"][number];
  /** The rule as it is now, or as it will be after the changes. */
  const rule = (r: Rule, changes: Change[] = []) =>
    any(
      r.map((t): Expr => {
        if (t.v < 0) return false;
        const change = changes.find((c) => c.v === t.v);
        if (change?.op === "set") return holds(change.value, t.op, t.value);
        return {
          name: variables[t.v].name,
          op: t.op,
          value: Number((t.value - (change?.value ?? 0)).toPrecision(15)),
          whole: whole[t.v],
        };
      }),
    );
  const rules = (list: Rule[], changes?: Change[]) =>
    all(list.map((r) => rule(r, changes)));
  const state = (quest: number, value: number): Expr =>
    quest < 0
      ? false
      : { name: quests[quest].name, op: "=", value, whole: true };
  /** Whether the failure rules of a quest hold now. */
  const failing = (quest: number): Expr => {
    const { failure } = story.quests[quest];
    return failure.length ? rules(failure) : false;
  };

  const starting = new Set([
    ...story.starts,
    ...(story.opening >= 0 ? [story.opening] : []),
  ]);
  const parts = g.lines.map((l, i): Part => {
    const options = l.choices.flatMap((c, at): Option[] => {
      const edge = story.edges[i][at];
      const label =
        lineLabel(l, losses.say) + " › " + (clip(oneLine(c.text)) || c.id);
      const quest = edge.quest;
      const when = edge.broken
        ? false
        : all([
            rules(edge.rules),
            ...(quest < 0
              ? []
              : [
                  state(quest, OPEN),
                  ...story.quests[quest].dependencies.map((d) =>
                    state(d, DONE),
                  ),
                  not(failing(quest)),
                ]),
            edge.target < 0
              ? true
              : rules(story.gates[edge.target], edge.changes),
          ]);
      if (when === false) {
        losses.add(
          message(
            "Left out, because players can never choose it. A link is missing or a rule can’t be met",
          ),
          label,
        );
        return [];
      }
      const changed = new Set(edge.changes.map((x) => x.v));
      const steps: Step[] = edge.changes.map((x) => ({
        name: variables[x.v].name,
        op: x.op,
        value: x.value,
      }));
      if (quest >= 0)
        steps.push({ name: quests[quest].name, op: "set", value: DONE });
      story.quests.forEach((q, n) => {
        if (
          n === quest ||
          !q.failure.some((r) => r.some((t) => changed.has(t.v)))
        )
          return;
        const fail = all([state(n, OPEN), failing(n)]);
        if (fail !== false) steps.push({ name: quests[n].name, fail });
      });
      const notes = [
        ...(oneLine(c.consequence)
          ? ["consequence: " + oneLine(c.consequence)]
          : []),
        ...(quest >= 0
          ? [
              "completes: " +
                (oneLine(g.quests[quest].title) || quests[quest].name),
            ]
          : []),
      ];
      const auto = isAuto(c, l);
      const text = oneLine(c.text);
      if (!auto && !text)
        losses.add(message("Choices without text are shown as “…”"), label);
      if (!auto && /\n/.test(plain(c.text).trim()))
        losses.add(
          message("Line breaks become spaces in these choices"),
          label,
        );
      return [
        {
          id: c.id,
          text: text || "…",
          auto,
          when,
          steps,
          target: edge.target < 0 ? "" : partNames[edge.target],
          notes,
        },
      ];
    });
    const text = plain(l.text);
    const paragraphs = text
      .split("\n")
      .map((x) => x.replace(/[ \t]+/g, " ").trim())
      .filter(Boolean);
    if (paragraphs.join("\n") !== text)
      losses.add(
        message("Extra spaces and empty lines are removed from"),
        lineLabel(l, losses.say),
      );
    if (!paragraphs.length)
      losses.add(
        message("Nothing is shown for these, because they have no text"),
        lineLabel(l, losses.say),
      );
    return {
      name: partNames[i],
      line: l,
      text: paragraphs,
      needs: starting.has(i) ? rules(story.gates[i]) : true,
      options,
      notes: lineNotes(l),
    };
  });

  const starts = g.lines.flatMap((l, i) =>
    l.entry?.trim() ? [{ name: partNames[i], label: oneLine(l.entry) }] : [],
  );
  if (!starts.length && parts.length)
    starts.push({ name: parts[0].name, label: "The first line" });
  missing(g, losses);
  return {
    title,
    variables,
    quests,
    starts,
    events: [...events].map(([label, lines], i) => ({
      name: eventNames[i],
      label: oneLine(label),
      ways: lines.map((l) => {
        const part = parts[places.get(l.id)!];
        return { when: part.needs, to: part.name };
      }),
    })),
    schedule: (g.schedule ?? []).flatMap((x) => {
      const to = places.get(x.line);
      return to === undefined
        ? []
        : [slotLabel(x, english) + ": " + partNames[to]];
    }),
    parts,
    losses,
  };
}
const clipWord = (text: string) => toLatin(oneLine(text)).slice(0, 24);
const slotLabel = (x: NonNullable<Game["schedule"]>[number], say: Say) =>
  [
    oneLine(x.npc),
    oneLine(x.place),
    say(message("{from} to {until}", { from: x.from, until: x.until })),
  ]
    .filter(Boolean)
    .join(" · ");
/** Parts of a game that none of the formats has a place for. */
function missing(g: Game, losses: Losses) {
  const languages = new Map<string, number>();
  for (const x of g.lines.flatMap((l) => [l, ...l.choices]))
    for (const [code, text] of Object.entries(x.translations))
      if (text.trim()) languages.set(code, (languages.get(code) ?? 0) + 1);
  for (const [code, n] of [...languages].sort())
    losses.add(
      message(
        "Not in the file: translations. Game JSON and the files for translators have them",
      ),
      code +
        ", " +
        losses.say(message({ one: "{n} text", other: "{n} texts" }, { n })),
    );
  for (const l of g.lines)
    if (l.audio || Object.values(l.takes ?? {}).some((t) => t.audio))
      losses.add(
        message("Not in the file: recordings. Game JSON has them"),
        lineLabel(l, losses.say),
      );
  for (const x of g.schedule ?? [])
    losses.add(
      message(
        "Not in the file: the schedule. A comment names the line for each entry",
      ),
      slotLabel(x, losses.say),
    );
  for (const x of g.scenarios ?? [])
    losses.add(
      message("Not in the file: saved tests"),
      oneLine(x.title) || x.id,
    );
}

export type Style = {
  variable: (name: string) => string;
  /** Room for rounding in numbers with decimals. */
  room: (value: number) => number;
  number: (value: number) => string;
};
/** Prints a test. The three languages write them the same way. */
export function print(x: Expr, style: Style, inside = false): string {
  if (typeof x === "boolean") return String(x);
  if ("not" in x) return "!(" + print(x.not, style) + ")";
  if ("all" in x || "any" in x) {
    const [list, word] = "all" in x ? [x.all, " && "] : [x.any, " || "];
    const text = [...new Set(list.map((y) => print(y, style, true)))];
    return inside && text.length > 1
      ? "(" + text.join(word) + ")"
      : text.join(word);
  }
  const v = style.variable(x.name);
  const than = (op: string, value: number) =>
    v +
    " " +
    op +
    " " +
    style.number(x.whole ? value : Number(value.toPrecision(12)));
  if (x.whole) return than(x.op === "=" ? "==" : x.op, x.value);
  // 0.1 + 0.2 is not quite 0.3 for a computer, but it is for a writer.
  const room = style.room(x.value);
  const [low, high] = [x.value - room, x.value + room];
  switch (x.op) {
    case "=":
      return "(" + than(">", low) + " && " + than("<", high) + ")";
    case "!=":
      return "(" + than("<", low) + " || " + than(">", high) + ")";
    case ">":
      return than(">", high);
    case "<":
      return than("<", low);
    case ">=":
      return than(">", low);
    case "<=":
      return than("<", high);
  }
}
/** A number in digits, never as 1e21, which the languages can't read. */
export function digits(value: number) {
  const short = String(value);
  if (!short.includes("e")) return short;
  return Number.isInteger(value)
    ? BigInt(value).toString()
    : value.toFixed(20).replace(/0+$/, "").replace(/\.$/, "");
}
/** Names numbers that an engine with 32-bit numbers rounds. */
export function roundedNumbers(plan: Plan, largest: number) {
  const seen = new Map<string, boolean>();
  const look = (name: string, value: number) => {
    const risky = Number.isInteger(value)
      ? Math.abs(value) > largest
      : Math.abs(value) > 10_000 ||
        Math.abs(value * 10_000 - Math.round(value * 10_000)) > 1e-6;
    if (risky) seen.set(name, true);
  };
  const walk = (x: Expr) => {
    if (typeof x === "boolean") return;
    if ("not" in x) walk(x.not);
    else if ("all" in x) x.all.forEach(walk);
    else if ("any" in x) x.any.forEach(walk);
    else look(x.name, x.value);
  };
  for (const v of plan.variables) look(v.name, v.initial);
  for (const part of plan.parts)
    for (const o of part.options) {
      walk(o.when);
      for (const s of o.steps) if ("op" in s) look(s.name, s.value);
    }
  for (const name of seen.keys())
    plan.losses.add(
      message(
        "These hold numbers that the engine rounds. It keeps about seven digits",
      ),
      plan.variables.find((v) => v.name === name)?.title || name,
    );
}
