import { useMemo, useRef } from "react";
import type { Game, Line } from "../../shared/model.ts";

/** True when two versions of a game have the same lines and links. */
export function sameShape(a: Game, b: Game) {
  return (
    a.lines === b.lines ||
    (a.lines.length === b.lines.length &&
      a.lines.every((x, i) => {
        const y = b.lines[i];
        return (
          x === y ||
          (x.id === y.id &&
            x.choices.length === y.choices.length &&
            x.choices.every(
              (c, j) =>
                c.id === y.choices[j].id && c.target === y.choices[j].target,
            ))
        );
      }))
  );
}

/** What the links between lines say. It stays the same while text changes. */
export function shapeOf(game: Game) {
  const places = new Map(game.lines.map((l, i) => [l.id, i]));
  const parents = new Map<string, string[]>();
  for (const l of game.lines)
    for (const { target } of l.choices)
      if (target) {
        const from = parents.get(target);
        if (!from) parents.set(target, [l.id]);
        else if (from.at(-1) !== l.id) from.push(l.id);
      }
  return { game, places, parents };
}
export type Shape = ReturnType<typeof shapeOf>;

/** Follows every incoming branch. A join can still have a single opening. */
export function rootOf({ parents }: Shape, id: string) {
  const pending = [id];
  const seen = new Set<string>();
  let root = "";
  while (pending.length) {
    const at = pending.pop()!;
    if (seen.has(at)) continue;
    seen.add(at);
    const incoming = parents.get(at);
    if (incoming) {
      for (const parent of incoming) pending.push(parent);
    } else {
      // Distinct conversations share this line. Don't guess which to play.
      if (root) return id;
      root = at;
    }
  }
  return root || id;
}

/**
 * The opening of the conversation each line belongs to: the first one that
 * reaches it. Closed loops form a conversation of their own.
 */
export function openings({ game, places, parents }: Shape) {
  const roots = new Map<string, string>();
  for (const root of [
    ...game.lines.filter((l) => !parents.has(l.id)),
    ...game.lines,
  ]) {
    if (roots.has(root.id)) continue;
    const pending = new Set([root.id]);
    for (const id of pending) {
      const at = places.get(id);
      if (at === undefined || roots.has(id)) continue;
      roots.set(id, root.id);
      for (const c of game.lines[at].choices)
        if (c.target) pending.add(c.target);
    }
  }
  return roots;
}

/** Works out the links again only when they change, not while writing. */
export function useShape(g: Game) {
  const kept = useRef(g);
  if (kept.current !== g && !sameShape(kept.current, g)) kept.current = g;
  const game = kept.current;
  return useMemo(() => shapeOf(game), [game]);
}
/** The line as it is now. */
export function lineIn(g: Game, shape: Shape, id: string): Line | undefined {
  return g.lines[shape.places.get(id) ?? -1];
}
