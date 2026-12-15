import {
  id,
  type Game,
  type Choice,
  type Line,
  type Project,
  outline,
} from "./model.ts";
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
            at: "",
            done: [],
            log: [],
          },
          q.failure,
        ),
    )
    .map((q) => q.id),
});
export function meets(s: State, conditions: Choice["conditions"]) {
  return conditions.every((c) => {
    if (!Object.hasOwn(s.values, c.variable)) return false;
    const a = s.values[c.variable],
      b = c.value;
    return {
      "=": a === b,
      "!=": a !== b,
      ">": a > b,
      "<": a < b,
      ">=": a >= b,
      "<=": a <= b,
    }[c.op];
  });
}
export function reasons(g: Game, s: State, c: Choice) {
  const out: string[] = [];
  const check = (rules: Choice["conditions"]) => {
    for (const r of rules)
      if (!meets(s, [r]))
        out.push(
          (g.variables.find((v) => v.id === r.variable)?.title ||
            "Unknown variable") +
            " needs " +
            r.op +
            " " +
            r.value +
            " (now " +
            (s.values[r.variable] ?? "missing") +
            ")",
        );
  };
  check(g.lines.find((l) => l.id === s.at)?.requirements || []);
  check(c.conditions);
  const target = g.lines.find((l) => l.id === c.target);
  if (c.target && !target) out.push("Missing destination");
  const quest = g.quests.find((q) => q.id === c.quest);
  if (c.quest && !quest) out.push("Unknown quest");
  if (quest) {
    if (s.done.includes(quest.id)) out.push("Already completed");
    if (
      s.failed?.includes(quest.id) ||
      (quest.failure?.length && meets(s, quest.failure))
    )
      out.push("Quest failed");
    for (const dep of quest.dependencies)
      if (!s.done.includes(dep))
        out.push(
          "Complete " + (g.quests.find((x) => x.id === dep)?.title || dep),
        );
    for (const step of quest.steps || [])
      if (!step.optional && !meets(s, step.conditions)) {
        out.push(step.title || "Unfinished objective");
        check(step.conditions);
      }
    check(quest.conditions);
  }
  const values = { ...s.values };
  for (const e of [...c.effects, ...(quest?.effects || [])]) {
    if (!Object.hasOwn(values, e.variable))
      out.push("Effect uses missing variable");
    else
      values[e.variable] = (e.op === "add" ? values[e.variable] : 0) + e.value;
  }
  if (target?.requirements && !meets({ ...s, values }, target.requirements))
    out.push("Destination requirements unmet after effects");
  return out;
}
export function available(g: Game, s: State, c: Choice) {
  return !reasons(g, s, c).length;
}
export function advance(g: Game, s: State, c: Choice): State {
  const node = g.lines.find((l) => l.id === s.at);
  if (!node?.choices.some((x) => x.id === c.id) || !available(g, s, c))
    throw Error("Unavailable choice");
  const values = { ...s.values },
    q = g.quests.find((q) => q.id === c.quest);
  for (const effect of [...c.effects, ...(q?.effects || [])]) {
    if (!Object.hasOwn(values, effect.variable))
      throw Error("Missing state variable");
    values[effect.variable] =
      effect.value + (effect.op === "add" ? values[effect.variable] : 0);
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
      "› " + c.text,
      ...[
        c.consequence,
        q && "Completed " + q.title + " · " + q.rewards,
      ].filter((x): x is string => !!x),
    ],
  };
}
export function continuity(p: Project) {
  const g = p.game || freshGame(),
    rows = outline(p),
    issues: string[] = [];
  const names = new Map<string, string>();
  const scene = (id: string) => rows.some((r) => r.scene.id === id);
  for (const e of p.entries) {
    for (const a of [e.title, ...e.aliases]) {
      const key = a.trim().toLowerCase();
      if (!key) continue;
      if (names.has(key) && names.get(key) !== e.title)
        issues.push(
          a + " occurs under both " + names.get(key) + " and " + e.title,
        );
      names.set(key, e.title);
    }
    const fields = new Map<string, string>();
    for (const f of e.fields || []) {
      const key = f.name.toLowerCase().trim();
      if (key && fields.has(key) && fields.get(key) !== f.value)
        issues.push(e.title + " has conflicting values for " + f.name);
      fields.set(key, f.value);
    }
    for (const r of e.relations || [])
      if (!p.entries.some((x) => x.id === r.other))
        issues.push(e.title + " has a missing relationship");
    for (const r of e.progression || [])
      if (!scene(r.scene))
        issues.push(e.title + " has a missing timeline scene");
  }
  for (const r of rows)
    for (const id of r.scene.cast || [])
      if (!p.entries.some((e) => e.id === id))
        issues.push(
          "Missing cast member in " + (r.scene.title || "chapter " + r.n),
        );
  const check = (c: Pick<Choice, "conditions" | "effects">, label: string) => {
    for (const r of [...c.conditions, ...c.effects])
      if (!g.variables.some((v) => v.id === r.variable))
        issues.push(label + " has an unknown variable");
    for (const r of c.conditions.filter((x) => x.op === "="))
      if (
        !meets(
          { values: { [r.variable]: r.value }, at: "", done: [], log: [] },
          c.conditions.filter((x) => x.variable === r.variable),
        )
      )
        issues.push(label + " has contradictory requirements");
  };
  const visited = new Set<string>();
  function walk(id: string, path: Set<string>) {
    if (path.has(id)) {
      issues.push("Circular quest requirement");
      return;
    }
    if (visited.has(id)) return;
    visited.add(id);
    const q = g.quests.find((q) => q.id === id);
    if (!q) {
      issues.push("Missing quest requirement");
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
      issues.push("Missing interaction for " + item.npc);
  for (const l of g.lines) {
    check(
      { conditions: l.requirements || [], effects: [] },
      l.speaker || "Event",
    );
    if (l.character && !p.entries.some((e) => e.id === l.character))
      issues.push(l.speaker + " has a missing character link");
    if (l.scene && !scene(l.scene))
      issues.push(l.speaker + " is attached to a missing scene");
    for (const c of l.choices) {
      if (c.target && !g.lines.some((t) => t.id === c.target))
        issues.push("Broken branch · " + c.text);
      if (c.quest && !g.quests.some((q) => q.id === c.quest))
        issues.push("Missing quest · " + c.text);
      check(c, c.text || "Untitled choice");
    }
  }
  return [...new Set(issues)];
}
export function dialogueCsv(g: Game) {
  const all = g.lines.flatMap((l) => [l, ...l.choices]);
  const langs = [
    ...new Set(all.flatMap((l) => Object.keys(l.translations))),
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
    for (const c of l.choices)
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
  return rows
    .map((row) =>
      row
        .map(
          (cell) =>
            '"' +
            (/^\s*[=+@-]/.test(cell) ? "'" : "") +
            cell.replaceAll('"', '""') +
            '"',
        )
        .join(","),
    )
    .join("\r\n");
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
