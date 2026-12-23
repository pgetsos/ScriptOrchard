import type { Comparison, Condition, Game } from "./model.ts";
import { english, message, type Say } from "./message.ts";
/**
 * True when no state can satisfy the list. An OR group is impossible only
 * when every alternative contradicts the plain conditions.
 */
export function impossible(rules: Condition[]) {
  const plain = rules.filter((r): r is Comparison => !("any" in r));
  return (
    contradicts(plain) ||
    rules.some(
      (r) => "any" in r && r.any.every((x) => contradicts([...plain, x])),
    )
  );
}
function contradicts(rules: Comparison[]) {
  for (const key of new Set(rules.map((r) => r.variable))) {
    const match = rules.filter((r) => r.variable === key);
    let low = -Infinity,
      high = Infinity;
    for (const { op, value } of match) {
      if (["=", ">", ">="].includes(op)) low = Math.max(low, value);
      if (["=", "<", "<="].includes(op)) high = Math.min(high, value);
    }
    if (
      low > high ||
      (low === high &&
        match.some((r) => r.value === low && ["!=", ">", "<"].includes(r.op)))
    )
      return true;
  }
  return false;
}
/** Looks at the links only. Depth counts the steps from the given starts. */
export function analyze(
  g: Game,
  starts: string[] = g.lines.slice(0, 1).map((l) => l.id),
  say: Say = english,
) {
  const nodes = new Map(g.lines.map((l) => [l.id, l])),
    quests = new Map(g.quests.map((q) => [q.id, q]));
  const edges = new Map<string, string[]>(),
    issues: string[] = [],
    lost = new Set<string>();
  const label = (id: string) => {
    const l = nodes.get(id)!;
    return (
      (l.speaker || say(message("Line"))) + " · " + (l.text || id).slice(0, 55)
    );
  };
  for (const q of g.quests)
    if (impossible(q.conditions))
      issues.push(say(message("Impossible quest · {name}", { name: q.title })));
  for (const line of g.lines) {
    const next: string[] = [];
    for (const c of line.choices) {
      const q = quests.get(c.quest);
      if (impossible([...c.conditions, ...(q?.conditions || [])])) {
        issues.push(
          say(
            message("Impossible conditions · {line} → {choice}", {
              line: label(line.id),
              choice: c.text || say(message("Continue")),
            }),
          ),
        );
        continue;
      }
      if (c.quest && !q) continue;
      if (c.target && nodes.has(c.target)) next.push(c.target);
    }
    edges.set(line.id, next);
  }
  const depth = new Map<string, number>(),
    queue: string[] = [];
  for (const id of new Set(starts))
    if (nodes.has(id)) {
      depth.set(id, 0);
      queue.push(id);
    }
  for (let i = 0; i < queue.length; i++)
    for (const target of edges.get(queue[i])!) {
      if (depth.has(target)) continue;
      depth.set(target, depth.get(queue[i])! + 1);
      queue.push(target);
    }
  const seen = new Set<string>(),
    active = new Set<string>();
  for (const id of nodes.keys()) {
    if (!depth.has(id)) {
      const issue = say(
        message("Unreachable from start · {line}", { line: label(id) }),
      );
      lost.add(issue);
      issues.push(issue);
    }
    const stack = [{ id, exit: false }];
    while (stack.length) {
      const frame = stack.pop()!;
      if (frame.exit) {
        active.delete(frame.id);
        continue;
      }
      if (active.has(frame.id)) {
        issues.push(
          say(message("Loop returns to {line}", { line: label(frame.id) })),
        );
        continue;
      }
      if (seen.has(frame.id)) continue;
      seen.add(frame.id);
      active.add(frame.id);
      stack.push(
        { ...frame, exit: true },
        ...edges.get(frame.id)!.map((id) => ({ id, exit: false })),
      );
    }
  }
  /** `lost` has the issues about lines without a way from the starts. */
  return { depth, issues: [...new Set(issues)], lost };
}
export const gameContext = (g?: Game) =>
  JSON.stringify(g, (key, v) =>
    key === "audio" || key === "position" ? undefined : v,
  );
