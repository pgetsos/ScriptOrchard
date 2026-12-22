// Compact project patches. Autosave sends only what changed since the last
// saved revision instead of the whole project. The server applies the patch to
// that exact revision and validates the result like a full upload.
//
// An operation either sets a value at a path, deletes a key, or rebuilds an
// array of identified items (scenes, entries, lines…) from a new id order plus
// the items that are new or changed. Unchanged items are taken from the base.
export type Path = (string | number)[];
export type Op =
  | { p: Path; v: unknown }
  | { p: Path; d: true }
  | { p: Path; ids: string[]; items: Record<string, unknown> };

const plain = (x: unknown): x is Record<string, unknown> =>
  !!x && typeof x === "object" && !Array.isArray(x);
const keyed = (list: unknown[]) => {
  const ids = list.map((x) =>
    plain(x) && typeof x.id === "string" ? x.id : "",
  );
  return ids.every(Boolean) && new Set(ids).size === ids.length ? ids : null;
};
function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a) && Array.isArray(b))
    return a.length === b.length && a.every((x, i) => same(x, b[i]));
  if (plain(a) && plain(b)) {
    const ka = Object.keys(a).filter((k) => a[k] !== undefined),
      kb = Object.keys(b).filter((k) => b[k] !== undefined);
    return (
      ka.length === kb.length && ka.every((k) => k in b && same(a[k], b[k]))
    );
  }
  return false;
}

/** Operations that turn `a` into `b`. Unchanged subtrees produce nothing. */
export function diff(a: unknown, b: unknown, path: Path = [], ops: Op[] = []) {
  if (a === b) return ops;
  if (plain(a) && plain(b)) {
    for (const key of Object.keys(b)) {
      if (b[key] === undefined) {
        if (a[key] !== undefined) ops.push({ p: [...path, key], d: true });
      } else if (!(key in a) || a[key] === undefined)
        ops.push({ p: [...path, key], v: b[key] });
      else diff(a[key], b[key], [...path, key], ops);
    }
    for (const key of Object.keys(a))
      if (a[key] !== undefined && !(key in b))
        ops.push({ p: [...path, key], d: true });
    return ops;
  }
  if (Array.isArray(a) && Array.isArray(b)) {
    const ia = keyed(a),
      ib = keyed(b);
    if (
      ia &&
      ib &&
      (ia.length !== ib.length || ia.some((id, i) => id !== ib[i]))
    ) {
      const old = new Map(ia.map((id, i) => [id, a[i]]));
      const items: Record<string, unknown> = {};
      ib.forEach((id, i) => {
        if (!old.has(id) || !same(old.get(id), b[i])) items[id] = b[i];
      });
      ops.push({ p: path, ids: ib, items });
      return ops;
    }
    if (a.length === b.length) {
      a.forEach((x, i) => diff(x, b[i], [...path, i], ops));
      return ops;
    }
  }
  if (!same(a, b)) ops.push({ p: path, v: b });
  return ops;
}

const forbidden = new Set(["__proto__", "prototype", "constructor"]);
function container(root: any, path: Path) {
  let at = root;
  for (const key of path) {
    if (typeof key === "string" && forbidden.has(key))
      throw Error("Invalid patch");
    if (!at || typeof at !== "object" || !(key in at))
      throw Error("Invalid patch");
    at = at[key];
  }
  return at;
}

/** Applies operations to a copy of `base`. Throws on any path that doesn't fit. */
export function apply<T>(base: T, ops: unknown): T {
  if (!Array.isArray(ops) || ops.length > 200000) throw Error("Invalid patch");
  let root: any = structuredClone(base);
  for (const op of ops as Op[]) {
    if (!plain(op) || !Array.isArray(op.p) || op.p.length > 64)
      throw Error("Invalid patch");
    const path = op.p;
    if (
      !path.every(
        (k) => typeof k === "string" || (Number.isInteger(k) && k >= 0),
      )
    )
      throw Error("Invalid patch");
    const next = (value: unknown) => {
      if (!path.length) root = value;
      else {
        const parent = container(root, path.slice(0, -1)),
          key = path[path.length - 1];
        if (typeof key === "string" && forbidden.has(key))
          throw Error("Invalid patch");
        if (!parent || typeof parent !== "object") throw Error("Invalid patch");
        if (
          Array.isArray(parent) &&
          (typeof key !== "number" || key >= parent.length)
        )
          throw Error("Invalid patch");
        parent[key] = value;
      }
    };
    if ("ids" in op) {
      const list = container(root, path);
      if (!Array.isArray(list) || !Array.isArray(op.ids) || !plain(op.items))
        throw Error("Invalid patch");
      const old = new Map(
        list.filter(plain).map((x) => [x.id as string, x as unknown]),
      );
      next(
        op.ids.map((id) => {
          const item = Object.hasOwn(op.items, id) ? op.items[id] : old.get(id);
          if (item === undefined) throw Error("Invalid patch");
          return item;
        }),
      );
    } else if ("d" in op) {
      if (!path.length) throw Error("Invalid patch");
      const parent = container(root, path.slice(0, -1)),
        key = path[path.length - 1];
      if (!plain(parent) || typeof key !== "string" || forbidden.has(key))
        throw Error("Invalid patch");
      delete parent[key];
    } else if ("v" in op) next(op.v);
    else throw Error("Invalid patch");
  }
  return root;
}
