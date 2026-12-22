import type { Game } from "./model.ts";
import { advance, available, start, meets, type State } from "./game.ts";
export function simulate(g: Game, limit = 8000) {
  const roots = g.lines.filter((l) => l.entry);
  if (!roots.length && g.lines.length) roots.push(g.lines[0]);
  const seen = new Map<string, number>(),
    choices = new Set<string>(),
    lines = new Set<string>(),
    won = new Set<string>();
  const queue: { s: State; parent: number; via: string; back: number[] }[] = [],
    escapes = new Set<number>(),
    blocked = new Set<number>();
  let truncated = false,
    transitions = 0;
  function push(s: State, parent = -1, via = "") {
    const key = JSON.stringify([
      s.at,
      s.values,
      [...s.done].sort(),
      [...(s.failed || [])].sort(),
    ]);
    const existing = seen.get(key);
    if (existing !== undefined) {
      if (parent >= 0) queue[existing].back.push(parent);
      return;
    }
    if (queue.length >= limit) {
      truncated = true;
      return;
    }
    seen.set(key, queue.length);
    queue.push({
      s: { ...s, log: [] },
      parent,
      via,
      back: parent < 0 ? [] : [parent],
    });
  }
  const endings = new Map<string, { index: number; last: string }>();
  for (const l of roots) push(start(g, l.id));
  for (let i = 0; i < queue.length; i++) {
    const { s } = queue[i],
      node = g.lines.find((l) => l.id === s.at)!;
    lines.add(s.at);
    if (!meets(s, node.requirements || [])) {
      blocked.add(i);
      continue;
    }
    if (!node.choices.length) {
      escapes.add(i);
      if (!endings.has(s.at)) endings.set(s.at, { index: i, last: "" });
      continue;
    }
    let count = 0;
    for (const c of node.choices) {
      if (++transitions > 100000) {
        truncated = true;
        break;
      }
      if (!available(g, s, c)) continue;
      try {
        const next = advance(g, s, c);
        if (!Object.values(next.values).every(Number.isFinite)) {
          truncated = true;
          continue;
        }
        choices.add(c.id);
        count++;
        if (c.quest) won.add(c.quest);
        if (!next.at) {
          escapes.add(i);
          if (!endings.has(c.id))
            endings.set(c.id, { index: i, last: c.text || "End" });
        } else push(next, i, c.text || "Continue");
      } catch {}
    }
    if (transitions > 100000) break;
    if (!count) blocked.add(i);
  }
  for (const i of escapes)
    for (const predecessor of queue[i].back) escapes.add(predecessor);
  function trace(index: number, last = "") {
    const path = last ? [last] : [];
    while (queue[index].parent >= 0 && path.length < 100) {
      path.push(queue[index].via);
      index = queue[index].parent;
    }
    if (queue[index].parent >= 0) path.push("…");
    else
      path.push(
        g.lines.find((l) => l.id === queue[index].s.at)?.text || "Start",
      );
    return path.reverse().join(" → ");
  }
  const dead = queue
    .map((_, i) => i)
    .filter((i) => blocked.has(i) || (!truncated && !escapes.has(i)));
  return {
    states: queue.length,
    truncated,
    dead: dead.length,
    locks: dead.slice(0, 40).map((i) => ({
      at: queue[i].s.at,
      values: queue[i].s.values,
      kind: blocked.has(i) ? "No eligible choices" : "No path to an ending",
      path: trace(i),
    })),
    endings: [...endings.values()].map(({ index, last }) => trace(index, last)),
    missing: g.lines.flatMap((l) => [
      ...(!lines.has(l.id)
        ? [
            {
              id: l.id,
              label: (l.choices.length ? "Line" : "Ending") + " · " + l.text,
            },
          ]
        : []),
      ...l.choices
        .filter((c) => !choices.has(c.id))
        .map((c) => ({
          id: l.id,
          label: (c.target ? "Choice" : "Ending") + " · " + c.text,
        })),
    ]),
    quests: g.quests.filter((q) => !won.has(q.id)).map((q) => q.title),
  };
}
