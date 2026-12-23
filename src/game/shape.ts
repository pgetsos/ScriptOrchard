import { useMemo, useRef } from "react";
import type { Game, Line } from "../../shared/model.ts";
import { sameShape, shapeOf, type Shape } from "../../shared/shape.ts";
export * from "../../shared/shape.ts";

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
