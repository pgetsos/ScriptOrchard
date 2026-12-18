import type { Project } from "../server/model.ts";

/** Whether two versions differ at most in the text of scenes. */
export function sameFrame(a: Project, b: Project) {
  const same = (x: object, y: object, skip: string[]) =>
    [...new Set([...Object.keys(x), ...Object.keys(y)])].every(
      (k) => skip.includes(k) || Object.is((x as any)[k], (y as any)[k]),
    );
  const each = <T extends object>(
    x: T[],
    y: T[],
    skip: string[],
    inside: (m: T, n: T) => boolean = () => true,
  ) =>
    x.length === y.length &&
    x.every((m, i) => m === y[i] || (same(m, y[i], skip) && inside(m, y[i])));
  return (
    a === b ||
    (same(a, b, ["acts"]) &&
      each(a.acts, b.acts, ["chapters"], (m, n) =>
        each(m.chapters, n.chapters, ["scenes"], (c, d) =>
          each(c.scenes, d.scenes, ["body", "html"]),
        ),
      ))
  );
}
