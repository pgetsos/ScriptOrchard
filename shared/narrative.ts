import type { Game, Project } from "./model.ts";
import { advance, continuity, meets, reasons, start, wording } from "./game.ts";
import { analyze } from "./graph.ts";
import { simulate } from "./simulate.ts";
import { namedStarts, startLines } from "./story.ts";
import { review, take } from "./production.ts";

export type Scenario = NonNullable<Game["scenarios"]>[number];
export function replay(g: Game, scenario: Scenario) {
  let state = start(g, scenario.start);
  const nodes = new Map(g.lines.map((l) => [l.id, l]));
  const first = nodes.get(state.at);
  const result = (step: number, error: string) => ({
    id: scenario.id,
    title: scenario.title,
    passed: !error,
    step,
    error,
    state,
  });
  if (!first) return result(0, "Missing starting line");
  if (!meets(state, first.requirements || []))
    return result(0, "Start requirements unmet");
  for (const [i, id] of scenario.path.entries()) {
    const line = nodes.get(state.at);
    if (!line) return result(i + 1, "Route already ended");
    const option = line.choices.find((c) => c.id === id);
    if (!option) return result(i + 1, "Missing choice on this line");
    const blocked = reasons(g, state, option);
    if (blocked.length) return result(i + 1, blocked.join(" · "));
    state = advance(g, state, option);
    if (!Object.values(state.values).every(Number.isFinite))
      return result(i + 1, "State exceeded numeric range");
  }
  const target = nodes.get(state.at);
  const pass = scenario.expected
    ? state.at === scenario.expected
    : !target?.choices.length;
  return result(
    scenario.path.length,
    pass
      ? ""
      : scenario.expected && !nodes.has(scenario.expected)
        ? "Missing expected line"
        : "Unexpected destination",
  );
}

export function narrativeReport(g: Game, project?: Project, limit = 8000) {
  const routes = simulate(g, limit);
  const scenarios = (g.scenarios || []).map((t) => replay(g, t));
  const graph = analyze(
    g,
    startLines(g).map((l) => l.id),
  ).issues.filter((x) => !x.startsWith("Unreachable from start"));
  const references: string[] = [];
  const names = new Set<string>();
  const ids = new Set(g.lines.map((l) => l.id));
  for (const l of g.lines) {
    const name = l.entry?.trim();
    if (l.entry && !name) references.push("Blank start name · " + l.id);
    if (name && names.has(name)) references.push("Duplicate start · " + name);
    if (name) names.add(name);
  }
  // A start may need an earlier conversation. It is blocked only when no way
  // of playing ever meets its requirements.
  for (const x of routes.starts)
    if (!x.possible && x.certain) references.push("Blocked start · " + x.id);
  for (const l of g.lines)
    for (const c of l.choices) {
      if (c.target && !ids.has(c.target))
        references.push("Broken branch · " + c.id);
      if (c.quest && !g.quests.some((q) => q.id === c.quest))
        references.push("Missing quest · " + c.id);
    }
  const rows = wording(g);
  const languages = new Set(rows.flatMap((r) => Object.keys(r.translations)));
  const production = ["", ...languages].map((code) => {
    const spoken = g.lines.filter((l) => l.text.trim());
    const recordings = spoken.map((l) => take(l, code));
    return {
      locale: code || "Source",
      pending: code
        ? rows.filter((r) => r.text.trim() && review(r, code) !== "Approved")
            .length
        : 0,
      missingAudio: recordings.filter((t) => !t.audio).length,
      stale: recordings.filter((t) => t.stale).length,
      retakes: recordings.filter((t) => t.status === "Retake").length,
    };
  });
  const passed =
    !!g.lines.length &&
    !references.length &&
    !routes.truncated &&
    !routes.dead &&
    scenarios.every((t) => t.passed);
  return {
    version: 1,
    passed,
    partial: routes.truncated,
    starts: namedStarts(g).map((l) => l.id),
    references,
    continuity: project ? continuity(project) : undefined,
    graph,
    routes,
    production,
    scenarios,
  };
}
