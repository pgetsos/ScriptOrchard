import {
  id,
  type Game,
  type Choice,
  type Comparison,
  type Condition,
  type Line,
  type Project,
  outline,
} from "./model.ts";
import { english, message, type Message, type Say } from "./message.ts";
import { toCsv } from "./csv.ts";
import { toLatin } from "./letters.ts";
import { speakerNames } from "./speakers.ts";
export const freshGame = (): Game => ({ lines: [], variables: [], quests: [] });
export const line = (scene: string): Line => ({
  id: id(),
  scene,
  kind: "Dialogue",
  speaker: "",
  text: "",
  translations: {},
  choices: [],
});
export const choice = (): Choice => ({
  id: id(),
  text: "",
  target: "",
  consequence: "",
  quest: "",
  conditions: [],
  effects: [],
  translations: {},
});
export type State = {
  values: Record<string, number>;
  done: string[];
  failed?: string[];
  at: string;
  log: string[];
};
export const start = (g: Game, at = g.lines[0]?.id || ""): State => ({
  values: Object.fromEntries(g.variables.map((v) => [v.id, v.initial])),
  done: [],
  at,
  log: [],
  failed: g.quests
    .filter(
      (q) =>
        q.failure?.length &&
        meets(
          {
            values: Object.fromEntries(
              g.variables.map((v) => [v.id, v.initial]),
            ),
          },
          q.failure,
        ),
    )
    .map((q) => q.id),
});
/** Numbers that differ only by binary rounding count as equal. */
const same = (a: number, b: number) =>
  a === b ||
  Math.abs(a - b) < Math.max(1e-9, 1e-12 * Math.max(Math.abs(a), Math.abs(b)));
/** The value after an effect. 0.1 + 0.2 gives 0.3, as a writer expects. */
export const applied = (
  now: number,
  effect: { op: "set" | "add"; value: number },
) =>
  effect.op === "add"
    ? Number((now + effect.value).toPrecision(15))
    : effect.value;
export function holds(a: number, op: Comparison["op"], b: number) {
  switch (op) {
    case "=":
      return same(a, b);
    case "!=":
      return !same(a, b);
    case ">":
      return a > b && !same(a, b);
    case "<":
      return a < b && !same(a, b);
    case ">=":
      return a >= b || same(a, b);
    case "<=":
      return a <= b || same(a, b);
  }
}
const compare = (s: Pick<State, "values">, c: Comparison) =>
  Object.hasOwn(s.values, c.variable) &&
  holds(s.values[c.variable], c.op, c.value);
/** Every item must hold. An { any } group holds when one comparison does. */
export function meets(s: Pick<State, "values">, conditions: Condition[]) {
  return conditions.every((c) =>
    "any" in c ? c.any.some((x) => compare(s, x)) : compare(s, c),
  );
}
/** Every comparison in a condition list, including those in OR groups. */
export function comparisons(conditions: Condition[]): Comparison[] {
  return conditions.flatMap((c) => ("any" in c ? c.any : [c]));
}
/**
 * A handoff between NPC lines that the game advances without a player
 * choice. It must be the line's only choice. Older projects stored these as
 * an unconditional choice labelled "Continue".
 */
export function isAuto(
  c: Pick<Choice, "id" | "auto" | "text" | "conditions" | "effects" | "quest">,
  l: { choices: { id: string }[] },
) {
  if (l.choices.length !== 1 || l.choices[0].id !== c.id) return false;
  if (c.auto !== undefined) return c.auto;
  return (
    c.text === "Continue" &&
    !c.conditions.length &&
    !c.effects.length &&
    !c.quest
  );
}
/** Why a choice can't be made now, or nothing. */
export function reasons(g: Game, s: State, c: Choice, say: Say = english) {
  const out: string[] = [];
  const explain = (r: Comparison) =>
    say(
      message("{name} needs {rule} (now {now})", {
        name:
          g.variables.find((v) => v.id === r.variable)?.title ||
          say(message("Unknown variable")),
        rule: r.op + " " + r.value,
        now: String(s.values[r.variable] ?? say(message("missing"))),
      }),
    );
  const check = (rules: Condition[]) => {
    for (const r of rules)
      if (!meets(s, [r]))
        out.push(
          "any" in r
            ? say(
                message("One of: {rules}", {
                  rules: r.any
                    .map(explain)
                    .reduce((a, b) => say(message("{a} or {b}", { a, b }))),
                }),
              )
            : explain(r),
        );
  };
  check(g.lines.find((l) => l.id === s.at)?.requirements || []);
  check(c.conditions);
  const target = g.lines.find((l) => l.id === c.target);
  if (c.target && !target) out.push(say(message("Missing destination")));
  const quest = g.quests.find((q) => q.id === c.quest);
  if (c.quest && !quest) out.push(say(message("Unknown quest")));
  if (quest) {
    if (s.done.includes(quest.id)) out.push(say(message("Already completed")));
    if (
      s.failed?.includes(quest.id) ||
      (quest.failure?.length && meets(s, quest.failure))
    )
      out.push(say(message("Quest failed")));
    for (const dep of quest.dependencies)
      if (!s.done.includes(dep))
        out.push(
          say(
            message("Complete {name}", {
              name: g.quests.find((x) => x.id === dep)?.title || dep,
            }),
          ),
        );
    for (const step of quest.steps || [])
      if (!step.optional && !meets(s, step.conditions)) {
        out.push(step.title || say(message("Unfinished objective")));
        check(step.conditions);
      }
    check(quest.conditions);
  }
  const values = { ...s.values };
  for (const e of [...c.effects, ...(quest?.effects || [])]) {
    if (!Object.hasOwn(values, e.variable))
      out.push(say(message("Effect uses missing variable")));
    else values[e.variable] = applied(values[e.variable], e);
  }
  if (target?.requirements && !meets({ ...s, values }, target.requirements))
    out.push(say(message("Destination requirements unmet after effects")));
  return out;
}
export function available(g: Game, s: State, c: Choice) {
  return !reasons(g, s, c).length;
}
export function advance(
  g: Game,
  s: State,
  c: Choice,
  say: Say = english,
): State {
  const node = g.lines.find((l) => l.id === s.at);
  if (!node?.choices.some((x) => x.id === c.id) || !available(g, s, c))
    throw Error("Unavailable choice");
  const values = { ...s.values },
    q = g.quests.find((q) => q.id === c.quest);
  for (const effect of [...c.effects, ...(q?.effects || [])]) {
    if (!Object.hasOwn(values, effect.variable))
      throw Error("Missing state variable");
    values[effect.variable] = applied(values[effect.variable], effect);
  }
  return {
    values,
    done: q ? [...s.done, q.id] : s.done,
    failed: [
      ...new Set([
        ...(s.failed || []),
        ...g.quests
          .filter(
            (t) =>
              !s.done.includes(t.id) &&
              t !== q &&
              t.failure?.length &&
              meets({ ...s, values }, t.failure),
          )
          .map((t) => t.id),
      ]),
    ],
    at: c.target,
    log: [
      ...s.log,
      node.speaker + " · " + node.text,
      ...(isAuto(c, node) ? [] : ["› " + c.text]),
      ...[
        c.consequence,
        q &&
          say(message("Completed {name}", { name: q.title })) +
            " · " +
            q.rewards,
      ].filter((x): x is string => !!x),
    ],
  };
}
/** The same in English, for reports. */
export const continuity = (p: Project) => findIssues(p).map(english);
export function findIssues(p: Project): Message[] {
  const g = p.game || freshGame(),
    rows = outline(p),
    issues = new Map<string, Message>();
  const report = (issue: Message) => issues.set(english(issue), issue);
  const names = new Map<string, string>();
  const scene = (id: string) => rows.some((r) => r.scene.id === id);
  for (const e of p.entries) {
    for (const a of [e.title, ...e.aliases]) {
      const key = a.trim().toLowerCase();
      if (!key) continue;
      if (names.has(key) && names.get(key) !== e.title)
        report(
          message("{name} occurs under both {first} and {second}", {
            name: a,
            first: names.get(key)!,
            second: e.title,
          }),
        );
      names.set(key, e.title);
    }
    const fields = new Map<string, string>();
    for (const f of e.fields || []) {
      const key = f.name.toLowerCase().trim();
      if (key && fields.has(key) && fields.get(key) !== f.value)
        report(
          message("{name} has conflicting values for {field}", {
            name: e.title,
            field: f.name,
          }),
        );
      fields.set(key, f.value);
    }
    for (const r of e.relations || [])
      if (!p.entries.some((x) => x.id === r.other))
        report(message("{name} has a missing relationship", { name: e.title }));
    for (const r of e.progression || [])
      if (!scene(r.scene))
        report(
          message("{name} has a missing timeline scene", { name: e.title }),
        );
  }
  for (const r of rows)
    for (const id of r.scene.cast || [])
      if (!p.entries.some((e) => e.id === id))
        report(
          r.scene.title
            ? message("Missing cast member in {name}", { name: r.scene.title })
            : message("Missing cast member in chapter {n}", { n: r.n }),
        );
  const check = (c: Pick<Choice, "conditions" | "effects">, label: string) => {
    for (const r of [...comparisons(c.conditions), ...c.effects])
      if (!g.variables.some((v) => v.id === r.variable))
        report(message("{name} has an unknown variable", { name: label }));
    const plain = c.conditions.filter((x): x is Comparison => !("any" in x));
    for (const r of plain.filter((x) => x.op === "="))
      if (
        !meets(
          { values: { [r.variable]: r.value } },
          plain.filter((x) => x.variable === r.variable),
        )
      )
        report(
          message("{name} has contradictory requirements", { name: label }),
        );
  };
  const visited = new Set<string>();
  function walk(id: string, path: Set<string>) {
    if (path.has(id)) {
      report(message("Circular quest requirement"));
      return;
    }
    if (visited.has(id)) return;
    visited.add(id);
    const q = g.quests.find((q) => q.id === id);
    if (!q) {
      report(message("Missing quest requirement"));
      return;
    }
    check(q, q.title);
    for (const conditions of [
      q.failure,
      ...(q.steps || []).map((t) => t.conditions),
    ])
      if (conditions) check({ conditions, effects: [] }, q.title);
    for (const k of q.dependencies) walk(k, new Set([...path, id]));
  }
  for (const q of g.quests) walk(q.id, new Set());
  for (const item of g.schedule || [])
    if (item.line && !g.lines.some((l) => l.id === item.line))
      report(message("Missing interaction for {name}", { name: item.npc }));
  for (const l of g.lines) {
    check(
      { conditions: l.requirements || [], effects: [] },
      l.speaker || "Event",
    );
    if (l.character && !p.entries.some((e) => e.id === l.character))
      report(
        message("{name} has a missing character link", { name: l.speaker }),
      );
    if (l.scene && !scene(l.scene))
      report(
        message("{name} is attached to a missing scene", { name: l.speaker }),
      );
    for (const c of l.choices) {
      if (c.target && !g.lines.some((t) => t.id === c.target))
        report(message("Broken branch · {text}", { text: c.text }));
      if (c.quest && !g.quests.some((q) => q.id === c.quest))
        report(message("Missing quest · {text}", { text: c.text }));
      check(c, c.text || "Untitled choice");
    }
  }
  return [...issues.values()];
}
/** Lines and the player choices that need wording, without handoffs. */
export function wording(g: Game) {
  return g.lines.flatMap((l) => [l, ...l.choices.filter((c) => !isAuto(c, l))]);
}
export function dialogueCsv(g: Game) {
  const all = wording(g);
  const names = speakerNames(g);
  const langs = [
    ...new Set([...all, ...names].flatMap((l) => Object.keys(l.translations))),
  ].sort();
  const rows = [
    [
      "id",
      "parent",
      "kind",
      "speaker",
      "scene",
      "source",
      "target",
      "consequence",
      "quest",
      "conditions",
      "effects",
      "emotion",
      "direction",
      "recording",
      ...langs,
    ],
  ];
  for (const l of g.lines) {
    rows.push([
      l.id,
      "",
      l.kind,
      l.speaker,
      l.scene,
      l.text,
      "",
      "",
      "",
      "",
      "",
      l.emotion || "",
      l.direction || "",
      l.recording || "",
      ...langs.map((k) => l.translations[k] || ""),
    ]);
    for (const c of l.choices.filter((c) => !isAuto(c, l)))
      rows.push([
        c.id,
        l.id,
        "Choice",
        "Player",
        l.scene,
        c.text,
        c.target,
        c.consequence,
        c.quest,
        JSON.stringify(c.conditions),
        JSON.stringify(c.effects),
        "",
        "",
        "",
        ...langs.map((k) => c.translations[k] || ""),
      ]);
  }
  for (const name of names)
    rows.push([
      name.id,
      "",
      "Speaker",
      ...Array.from({ length: 2 }, () => ""),
      name.text,
      ...Array.from({ length: 8 }, () => ""),
      ...langs.map((k) => name.translations[k] || ""),
    ]);
  return toCsv(rows);
}
/**
 * Start names Godot cannot load: a repeated name makes the runtime reject
 * the whole file. A name of only spaces is ignored at runtime.
 */
export function entryIssues(g: Game, say: Say = english) {
  const seen = new Map<string, Line>();
  const issues: { line: string; name: string; message: string }[] = [];
  for (const l of g.lines) {
    if (!l.entry) continue;
    const name = l.entry.trim();
    const prior = seen.get(name);
    if (!name)
      issues.push({
        line: l.id,
        name,
        message: say(
          message("Start name has only spaces. Clear it or enter a name."),
        ),
      });
    else if (prior)
      issues.push({
        line: l.id,
        name,
        message: say(
          message(
            "Start name “{name}” is also used by {line}. Godot rejects repeated start names.",
            {
              name,
              line:
                (prior.speaker || say(message("another line"))) +
                " · " +
                (prior.text.slice(0, 40) || prior.id),
            },
          ),
        ),
      });
    else seen.set(name, l);
  }
  return issues;
}
/** Every place a condition or effect refers to the variable. */
export function variableUsages(g: Game, variable: string, say: Say = english) {
  const places: string[] = [];
  const uses = (rules: { variable: string }[]) =>
    rules.some((r) => r.variable === variable);
  const label = (l: Line) =>
    (l.speaker || say(message("Narration"))) +
    " · " +
    (l.text.slice(0, 40) || l.id);
  for (const l of g.lines) {
    if (uses(comparisons(l.requirements || [])))
      places.push(say(message("{name} requirements", { name: label(l) })));
    for (const c of l.choices)
      if (uses([...comparisons(c.conditions), ...c.effects]))
        places.push(label(l) + " → " + (c.text || say(message("handoff"))));
  }
  for (const q of g.quests) {
    const name = q.title || say(message("Untitled quest"));
    if (uses([...comparisons(q.conditions), ...q.effects]))
      places.push(say(message("{name} rules", { name })));
    if (uses(comparisons(q.failure || [])))
      places.push(say(message("{name} failure", { name })));
    for (const step of q.steps || [])
      if (uses(comparisons(step.conditions)))
        places.push(name + " · " + (step.title || say(message("objective"))));
  }
  return places;
}
const keyPattern = /^[a-z][a-z0-9_]*$/;
type Keyed = { id: string; key?: string };
/** Why a code key cannot be used for this record, or an empty string. */
export function keyProblem(
  list: Keyed[],
  id: string,
  key: string,
  say: Say = english,
) {
  if (!key) return "";
  if (key.length > 64) return say(message("Use at most 64 characters."));
  if (!keyPattern.test(key))
    return say(
      message(
        "Start with a lowercase letter, then use lowercase letters, digits or underscores.",
      ),
    );
  if (list.some((r) => r.id !== id && (r.key === key || r.id === key)))
    return say(message("Another item already uses this key."));
  return "";
}
/** A free code key derived from a title, e.g. "Trust in Mira" → trust_in_mira. */
export function suggestKey(
  title: string,
  list: Keyed[],
  id: string,
  prefix: string,
) {
  let base = toLatin(title)
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 56)
    .replace(/_+$/, "");
  if (!base) return "";
  if (!/^[a-z]/.test(base)) base = prefix + "_" + base;
  for (let n = 1; ; n++) {
    const key = n === 1 ? base : base + "_" + n;
    if (!keyProblem(list, id, key)) return key;
  }
}
/**
 * A short content hash so a game can tell which export a save came from.
 * `more` stands for what belongs to the game but isn't in it.
 */
export function revisionOf(g: Game, more = "") {
  let hash = 0x811c9dc5;
  const text = JSON.stringify(g) + more;
  for (let i = 0; i < text.length; i++)
    hash = Math.imul(hash ^ text.charCodeAt(i), 0x01000193) >>> 0;
  return hash.toString(16).padStart(8, "0");
}
export function parseBranches(raw: string, g: Game): Choice[] {
  const data = JSON.parse(raw.trim().replace(/^```(?:json)?|```$/gi, ""));
  if (!Array.isArray(data) || !data.length || data.length > 10)
    throw Error("Expected one to ten choices");
  return data.map((item) => {
    const { text, consequence, target = "", variable = "", delta = 0 } = item;
    if (
      typeof text !== "string" ||
      !text.trim() ||
      typeof consequence !== "string" ||
      typeof target !== "string" ||
      (target && !g.lines.some((l) => l.id === target)) ||
      !Number.isFinite(delta) ||
      typeof variable !== "string" ||
      (variable && !g.variables.some((v) => v.id === variable)) ||
      (delta && !variable)
    )
      throw Error("Invalid choice or unknown game reference");
    return {
      ...choice(),
      text,
      consequence,
      target,
      effects: variable ? [{ op: "add" as const, variable, value: delta }] : [],
    };
  });
}
