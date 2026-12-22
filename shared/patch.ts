// Compact project patches. Autosave sends only what changed since the last
// saved revision instead of the whole project. The server applies the patch to
// that exact revision and validates the result like a full upload. Revisions
// are stored as patches too, see server/revisions.ts.
//
// An operation either sets a value at a path, deletes a key, or rebuilds an
// array of identified items (scenes, entries, lines…) from a new id order plus
// the items that are new. Unchanged items are taken from the base.
//
// Projects are never changed in place here. A new version shares every part
// that stayed the same with the previous one, so `===` finds what changed.
export type Path = (string | number)[];
export type Op =
  | { p: Path; v: unknown }
  | { p: Path; d: true }
  | { p: Path; ids: string[]; items: Record<string, unknown> };

export const plain = (x: unknown): x is Record<string, unknown> =>
  !!x && typeof x === "object" && !Array.isArray(x);
/** The ids of a list whose items all have a different one, otherwise null. */
export const keyed = (list: readonly unknown[]) => {
  const ids = list.map((x) =>
    plain(x) && typeof x.id === "string" ? x.id : "",
  );
  return ids.every(Boolean) && new Set(ids).size === ids.length ? ids : null;
};
/** Whether two JSON values match. A key set to undefined counts as absent. */
export function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a) && Array.isArray(b))
    return a.length === b.length && a.every((x, i) => same(x, b[i]));
  if (plain(a) && plain(b)) {
    const ka = Object.keys(a).filter((k) => a[k] !== undefined),
      kb = Object.keys(b).filter((k) => b[k] !== undefined);
    return (
      ka.length === kb.length &&
      ka.every((k) => Object.hasOwn(b, k) && same(a[k], b[k]))
    );
  }
  return false;
}
/** Sets a key. Assigning __proto__ would change what the object is instead. */
function put(target: Record<string, unknown>, key: string, value: unknown) {
  if (key === "__proto__")
    Object.defineProperty(target, key, {
      value,
      configurable: true,
      enumerable: true,
      writable: true,
    });
  else target[key] = value;
}
/** A deep copy that can be changed freely. Text is shared, so it is quick. */
export function copy<T>(value: T): T {
  if (Array.isArray(value)) return value.map(copy) as T;
  if (!plain(value)) return value;
  const next: Record<string, unknown> = {};
  for (const key of Object.keys(value)) put(next, key, copy(value[key]));
  return next as T;
}
/**
 * `next` with every part that equals `old` replaced by the old object. Returns
 * `old` itself when nothing changed.
 */
export function share<T>(old: unknown, next: T): T {
  if (old === next) return next;
  if (Array.isArray(old) && Array.isArray(next)) {
    // Items that moved are found by their id.
    const byId = new Map(
      old.flatMap((x) => (plain(x) && x.id ? [[x.id, x] as const] : [])),
    );
    let equal = old.length === next.length;
    const result = next.map((x, i) => {
      const at = old[i];
      const from =
        plain(x) && x.id && !(plain(at) && at.id === x.id)
          ? (byId.get(x.id) ?? at)
          : at;
      const item = share(from, x);
      if (item !== old[i]) equal = false;
      return item;
    });
    return (equal ? old : result) as T;
  }
  if (plain(old) && plain(next)) {
    const keys = Object.keys(next);
    let equal = keys.length === Object.keys(old).length;
    const result: Record<string, unknown> = {};
    for (const key of keys) {
      const known = Object.hasOwn(old, key);
      const part = known ? share(old[key], next[key]) : next[key];
      put(result, key, part);
      if (!known || part !== old[key]) equal = false;
    }
    return (equal ? old : result) as T;
  }
  return next;
}

/** Operations that turn `a` into `b`. Unchanged subtrees produce nothing. */
export function diff(a: unknown, b: unknown, path: Path = [], ops: Op[] = []) {
  if (a === b) return ops;
  if (plain(a) && plain(b)) {
    for (const key of Object.keys(b)) {
      if (b[key] === undefined) {
        if (Object.hasOwn(a, key) && a[key] !== undefined)
          ops.push({ p: [...path, key], d: true });
      } else if (!Object.hasOwn(a, key) || a[key] === undefined)
        ops.push({ p: [...path, key], v: b[key] });
      else diff(a[key], b[key], [...path, key], ops);
    }
    for (const key of Object.keys(a))
      if (a[key] !== undefined && !Object.hasOwn(b, key))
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
        if (!old.has(id)) put(items, id, b[i]);
      });
      ops.push({ p: path, ids: ib, items });
      // The list now has its new order. Items that stayed can differ inside.
      ib.forEach((id, i) => {
        if (old.has(id)) diff(old.get(id), b[i], [...path, i], ops);
      });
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
// Rebuilding a list costs as much as the list is long. A real patch rebuilds
// each list once, so this is far above any project and stops repeated ones.
const maxListWork = 1_000_000;
const invalid = () => Error("Invalid patch");

/**
 * Applies operations and returns the new version. `base` and the operations
 * stay as they are. Throws on any path that doesn't fit, and on an id that is
 * used twice: repeating one could turn a small patch into a huge project.
 */
export function apply<T>(base: T, ops: unknown): T {
  if (!Array.isArray(ops) || ops.length > 200000) throw invalid();
  // Containers created here can be changed. All others are copied first.
  const mine = new WeakSet<object>();
  let root: any = base;
  let work = 0;
  const own = (value: any) => {
    if (mine.has(value)) return value;
    const next = Array.isArray(value) ? value.slice() : { ...value };
    mine.add(next);
    return next;
  };
  /** The container at `path`, with everything on the way ready to change. */
  function container(path: Path): any {
    if (!root || typeof root !== "object") throw invalid();
    let at = (root = own(root));
    for (const key of path) {
      if (typeof key === "string" && forbidden.has(key)) throw invalid();
      if (!Object.hasOwn(at, key)) throw invalid();
      const next = at[key];
      if (!next || typeof next !== "object") throw invalid();
      at = at[key] = own(next);
    }
    return at;
  }
  for (const op of ops as Op[]) {
    if (!plain(op) || !Array.isArray(op.p) || op.p.length > 64) throw invalid();
    const path = op.p;
    if (
      !path.every(
        (k) => typeof k === "string" || (Number.isInteger(k) && k >= 0),
      )
    )
      throw invalid();
    const key = path[path.length - 1];
    if (typeof key === "string" && forbidden.has(key)) throw invalid();
    const set = (value: unknown) => {
      if (!path.length) {
        root = value;
        return;
      }
      const parent = container(path.slice(0, -1));
      if (
        Array.isArray(parent) &&
        (typeof key !== "number" || key >= parent.length)
      )
        throw invalid();
      parent[key!] = value;
    };
    if ("ids" in op) {
      const { ids, items } = op;
      const list = path.length ? container(path) : root;
      if (!Array.isArray(list) || !Array.isArray(ids) || !plain(items))
        throw invalid();
      work += list.length + ids.length;
      if (work > maxListWork || new Set(ids).size !== ids.length)
        throw invalid();
      const old = new Map(
        list.filter(plain).map((x) => [x.id as string, x as unknown]),
      );
      const next = ids.map((id) => {
        if (typeof id !== "string") throw invalid();
        const item = Object.hasOwn(items, id) ? items[id] : old.get(id);
        if (!plain(item) || item.id !== id) throw invalid();
        return item;
      });
      mine.add(next);
      set(next);
    } else if ("d" in op) {
      if (!path.length) throw invalid();
      const parent = container(path.slice(0, -1));
      if (!plain(parent) || typeof key !== "string") throw invalid();
      delete parent[key];
    } else if ("v" in op) set(op.v);
    else throw invalid();
  }
  return root;
}

// Two versions with equal digests hold the same project. Unchanged parts keep
// their digest, so checking a small change to a large project stays cheap.
const digests = new WeakMap<object, number>();
function hashText(text: string, seed = 0) {
  let a = 0xdeadbeef ^ seed,
    b = 0x41c6ce57 ^ seed;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 2654435761);
    b = Math.imul(b ^ c, 1597334677);
  }
  a =
    Math.imul(a ^ (a >>> 16), 2246822507) ^
    Math.imul(b ^ (b >>> 13), 3266489909);
  b =
    Math.imul(b ^ (b >>> 16), 2246822507) ^
    Math.imul(a ^ (a >>> 13), 3266489909);
  return 4294967296 * (2097151 & b) + (a >>> 0);
}
/**
 * A checksum of a JSON value that ignores the order of keys. It finds copies
 * that drifted apart. It is not a protection against forged data.
 */
export function digest(value: unknown): number {
  if (!value || typeof value !== "object")
    return hashText(typeof value + ":" + String(value));
  const known = digests.get(value);
  if (known !== undefined) return known;
  const parts = Array.isArray(value)
    ? value.map(digest)
    : Object.keys(value)
        .filter((k) => (value as any)[k] !== undefined)
        .sort()
        .map((k) => hashText(k) + "=" + digest((value as any)[k]));
  const result = hashText(parts.join(), Array.isArray(value) ? 1 : 2);
  digests.set(value, result);
  return result;
}
