import type { Game, Line, Project } from "./model.ts";
import { choice, line } from "./game.ts";
export function turns(g: Game, first: string) {
  const index = new Map(g.lines.map((l) => [l.id, l]));
  const todo = new Set([first]),
    rows: Line[] = [];
  for (const id of todo) {
    const l = index.get(id);
    if (!l) continue;
    rows.push(l);
    for (const c of l.choices) if (c.target) todo.add(c.target);
  }
  return rows;
}
export function reply(g: Game, from: string, branch?: string) {
  const i = g.lines.findIndex((l) => l.id === from);
  if (i === -1) return;
  const parent = g.lines[i],
    edge = parent.choices.find((c) => c.id === branch);
  if (branch ? !edge || edge.target : parent.choices.length) return;
  const next = line(parent.scene);
  const incoming = g.lines.filter((l) =>
    l.choices.some((c) => c.target === from),
  );
  if (incoming.length === 1 && incoming[0].speaker !== parent.speaker) {
    next.speaker = incoming[0].speaker;
    next.character = incoming[0].character;
  }
  if (edge) edge.target = next.id;
  else parent.choices.push({ ...choice(), text: "Continue", target: next.id });
  g.lines.splice(i + 1, 0, next);
  return next;
}

export function updateCast(p: Project) {
  if (!p.game) return;
  const names = new Map(p.entries.map((e) => [e.id, e.title]));
  for (const l of p.game.lines) {
    const name = l.character && names.get(l.character);
    if (name?.trim()) l.speaker = name;
  }
}
