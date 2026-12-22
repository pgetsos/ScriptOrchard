import { id as newId, type Game, type Line } from "../shared/model.ts";

export type Point = { x: number; y: number };
export type Item = {
  id: string;
  label: string;
  sub: string;
  position?: Point;
  links: { id: string; text: string; target: string }[];
};
export type Box = Item & Point & { h: number };
export type Link = { from: string; choice: string };
export const CARD = 270,
  GRIP = 40,
  ROW = 72,
  GAP_X = 130,
  GAP_Y = 40,
  PAD = 40,
  LIMIT = 100000;
export const clamp = (n: number, low: number, high: number) =>
  Math.min(high, Math.max(low, n));
export const cardHeight = (links: number) => GRIP + ROW + links * ROW;

export function trace(items: Item[]) {
  const parents = new Map<string, Set<string>>();
  const children = new Map<string, Set<string>>();
  for (const n of items) {
    parents.set(n.id, new Set());
    children.set(n.id, new Set());
  }
  for (const n of items)
    for (const { target } of n.links)
      if (parents.has(target)) {
        parents.get(target)!.add(n.id);
        children.get(n.id)!.add(target);
      }
  return { parents, children };
}

export function walk(
  graph: Map<string, Set<string>>,
  roots: string[],
  folds = new Set<string>(),
) {
  const seen = new Set<string>();
  const pending = [...roots];
  while (pending.length) {
    const id = pending.pop()!;
    if (seen.has(id)) continue;
    seen.add(id);
    if (!folds.has(id)) graph.get(id)?.forEach((child) => pending.push(child));
  }
  return seen;
}

// Hide only the portion exclusively reached through a collapsed card. Keep
// joins reached via other paths, isolated cycles, and the opening itself.
export function foldedIds(items: Item[], starts: string[], folds: Set<string>) {
  if (!folds.size) return new Set<string>();
  const { parents, children } = trace(items);
  const roots = [
    ...starts,
    ...items.filter((n) => !parents.get(n.id)?.size).map((n) => n.id),
  ];
  const all = walk(children, roots);
  for (const id of folds)
    if (!all.has(id)) {
      roots.push(id);
      walk(children, [id]).forEach((key) => all.add(key));
    }
  const visible = walk(children, roots, folds);
  return new Set([...all].filter((id) => !visible.has(id)));
}

// Automatic placement avoids pinned cards. Keep each connected band to the
// right of the previous band and use original line order for stable joins.
export function layout(items: Item[], starts: string[]): Box[] {
  const byId = new Map(items.map((n) => [n.id, n]));
  const placed = new Map<string, Point>();
  const free: number[] = [];
  const pinned = items
    .flatMap((n) =>
      n.position ? [{ ...n.position, h: cardHeight(n.links.length) }] : [],
    )
    .sort((a, b) => a.y - b.y);
  function band(roots: string[], column: number, top: number) {
    const queued = new Set<string>();
    const queue: { id: string; column: number; level: number }[] = [];
    for (const id of roots)
      if (byId.has(id) && !placed.has(id) && !queued.has(id)) {
        queued.add(id);
        queue.push({ id, column, level: top });
      }
    for (const step of queue) {
      const item = byId.get(step.id)!;
      const x = PAD + step.column * (CARD + GAP_X);
      const h = cardHeight(item.links.length);
      let y = Math.max(free[step.column] ?? top, step.level);
      if (!item.position) {
        for (const pin of pinned) {
          if (pin.y >= y + h + GAP_Y) break;
          if (Math.abs(x - pin.x) < CARD + 20 && pin.y + pin.h + GAP_Y > y)
            y = pin.y + pin.h + GAP_Y;
        }
        free[step.column] = y + h + GAP_Y;
      } else {
        free[step.column] ??= top;
      }
      placed.set(step.id, item.position ?? { x, y });
      for (const { target } of item.links)
        if (
          target &&
          byId.has(target) &&
          !placed.has(target) &&
          !queued.has(target)
        ) {
          queued.add(target);
          queue.push({ id: target, column: step.column + 1, level: y });
        }
    }
  }
  band(starts, 0, PAD);
  const trailing = free.length;
  const bottom = () => Math.max(PAD, ...free.slice(trailing).filter(Boolean));
  const pending = items.filter((n) => !placed.has(n.id));
  const pointed = new Set(pending.flatMap((n) => n.links.map((l) => l.target)));
  for (const n of pending)
    if (!pointed.has(n.id)) band([n.id], trailing, bottom());
  for (const n of pending)
    if (!placed.has(n.id)) band([n.id], trailing, bottom());
  return items.map((item) => ({
    ...item,
    ...placed.get(item.id)!,
    h: cardHeight(item.links.length),
  }));
}

export function shift(boxes: Box[], dx: number, dy: number) {
  const positions = new Map<string, Point>();
  if (!boxes.length) return positions;
  const x = clamp(
    dx,
    -Math.min(...boxes.map((b) => b.x)),
    LIMIT - Math.max(...boxes.map((b) => b.x)),
  );
  const y = clamp(
    dy,
    -Math.min(...boxes.map((b) => b.y)),
    LIMIT - Math.max(...boxes.map((b) => b.y)),
  );
  for (const b of boxes)
    positions.set(b.id, {
      x: clamp(b.x + x, 0, LIMIT),
      y: clamp(b.y + y, 0, LIMIT),
    });
  return positions;
}

export function duplicateLines(game: Game, boxes: Box[]): string[] {
  const positions = shift(
    boxes,
    0,
    Math.max(...boxes.map((b) => b.y + b.h)) +
      GAP_Y -
      Math.min(...boxes.map((b) => b.y)),
  );
  const originals = game.lines.filter((l) => positions.has(l.id));
  const ids = new Map(originals.map((l) => [l.id, newId()]));
  for (const original of originals) {
    const copy: Line = structuredClone(original);
    copy.id = ids.get(original.id)!;
    copy.position = positions.get(original.id);
    // Runtime entry keys and production assets belong to the original.
    delete copy.entry;
    delete copy.trigger;
    delete copy.audio;
    delete copy.recording;
    delete copy.takes;
    for (const cue of copy.sequence || []) cue.id = newId();
    for (const c of copy.choices) {
      c.id = newId();
      c.target = ids.get(c.target) ?? c.target;
    }
    game.lines.push(copy);
  }
  return [...ids.values()];
}

export function connectTo(
  game: Game,
  link: Link,
  target: string,
  quests = false,
) {
  if (quests) {
    const source = game.quests.find((q) => q.id === link.from);
    if (
      !source ||
      !target ||
      !game.quests.some((q) => q.id === target) ||
      target === source.id ||
      source.dependencies.includes(target)
    )
      return false;
    source.dependencies.push(target);
  } else {
    const choice = game.lines
      .find((l) => l.id === link.from)
      ?.choices.find((c) => c.id === link.choice);
    if (!choice || (target && !game.lines.some((l) => l.id === target)))
      return false;
    choice.target = target;
  }
  return true;
}
