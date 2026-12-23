// Combines what two writers, or two devices, changed since the version both
// started from. Everything that only one side changed goes in. Where both
// changed the same thing, the project keeps their version and mine is stored
// next to it in `conflicts`, until someone decides (see conflicts.ts). Nothing
// is dropped without a trace, and the result is always a valid project.

import { common, content, gaps, regions } from "./align.ts";
import { startingCategories } from "./categories.ts";
import { updateCast } from "./conversations.ts";
import { changeWords } from "./dictionary.ts";
import {
  id,
  newAct,
  newChapter,
  newScene,
  type Act,
  type Conflict,
  type Project,
  type Scene,
} from "./model.ts";
import { uniqueNotes } from "./noteParts.ts";
import { mergeText } from "./passages.ts";
import { digest, keyed, plain, same } from "./patch.ts";

export type Merged = { project: Project; conflicts: Conflict[] };
type Path = string[];
type Item = { id: string } & Record<string, unknown>;
type Draft = Omit<Conflict, "id" | "author" | "date">;
type Context = { add: (conflict: Draft) => void };
/** How a value is written down in a conflict. */
export const written = (value: unknown) =>
  value === undefined ? undefined : JSON.stringify(value);

// Running text. Other strings are names, dates, files and references, which
// only make sense as a whole.
const prose = new Set(
  (
    "body summary text description threads beats objectives requirements " +
    "rewards recap note glossary setup payoff consequence direction voice " +
    "value translations copyright dedication contact"
  ).split(" "),
);
const setLists = new Set(
  "tags aliases cast dependsOn dependencies history".split(" "),
);
// Parts that belong together, such as a recording and its length.
const whole = new Set(
  "tracking takes approvals path conditions effects".split(" "),
);
// Where a card sits is no reason to ask anyone. The last writer decides.
const layout = new Set(
  "position pin x y proofLanguages translatedFrom".split(" "),
);

const isText = (values: unknown[]) =>
  values.every((x) => x === undefined || typeof x === "string");
function clash(
  ctx: Context,
  path: Path,
  base: unknown,
  mine: unknown,
  theirs: unknown,
) {
  ctx.add({
    path,
    kind: "value",
    base: written(base),
    mine: written(mine),
    theirs: written(theirs),
  });
  return theirs;
}

/** Merges one value. `key` is its name, or that of the map it is in. */
function merge(
  base: unknown,
  mine: unknown,
  theirs: unknown,
  path: Path,
  key: string,
  ctx: Context,
): unknown {
  if (mine === theirs || mine === base || same(mine, base)) return theirs;
  if (theirs === base || same(theirs, base)) return mine;
  if (same(mine, theirs)) return theirs;
  if (key === "edited" || key === "date") {
    // Independent edits both stamp an item. The later one counts.
    const [a, b] = [mine, theirs].map((x) => Date.parse(String(x)));
    if (Number.isFinite(a) || Number.isFinite(b))
      return a >= b || Number.isNaN(b) ? mine : theirs;
  }
  if (layout.has(key)) return mine ?? theirs;
  if (key === "dictionary") {
    const [old, a, b] = [base, mine, theirs].map((x) => (x ?? []) as string[]);
    const removed = new Set(
      old.filter((w) => !a.includes(w) || !b.includes(w)),
    );
    return changeWords([], {
      add: [...a, ...b].filter((w) => !removed.has(w)),
    });
  }
  if (
    (mine === undefined || theirs === undefined) &&
    typeof base === "object"
  ) {
    // A whole part of the project, such as the game, was removed on one side.
    ctx.add(gone(path, mine !== undefined));
    return mine ?? theirs;
  }
  if (whole.has(key)) return clash(ctx, path, base, mine, theirs);
  if (isText([base, mine, theirs])) {
    if (!prose.has(key) || mine === undefined || theirs === undefined)
      return clash(ctx, path, base, mine, theirs);
    const { text, passages } = mergeText(
      (base as string) ?? "",
      mine as string,
      theirs as string,
    );
    for (const p of passages)
      ctx.add({
        path,
        kind: "passage",
        after: p.after || undefined,
        base: written(p.base),
        mine: written(p.mine),
        theirs: written(p.theirs),
      });
    return text;
  }
  const lists = [base, mine, theirs].map((x) => x ?? []);
  if (lists.every(Array.isArray)) {
    const [b, m, t] = lists as unknown[][];
    if (setLists.has(key)) return mergeSet(b, m, t);
    if ([b, m, t].every((list) => !list.length || keyed(list)))
      return mergeItems(b as Item[], m as Item[], t as Item[], path, ctx);
    return mergeSequence(b, m, t) ?? clash(ctx, path, base, mine, theirs);
  }
  if (plain(mine) && plain(theirs) && (base === undefined || plain(base)))
    return mergeObject(base ?? {}, mine, theirs, path, key, ctx);
  return clash(ctx, path, base, mine, theirs);
}
// Names of languages and characters are not names of fields.
const maps = new Set(["translations", "takes", "approvals", "translatedFrom"]);
function mergeObject(
  base: Record<string, unknown>,
  mine: Record<string, unknown>,
  theirs: Record<string, unknown>,
  path: Path,
  key: string,
  ctx: Context,
  skip: readonly string[] = [],
) {
  const result: Record<string, unknown> = {};
  for (const k of new Set([...Object.keys(theirs), ...Object.keys(mine)])) {
    if (skip.includes(k)) continue;
    // These follow from something else: the entry of a character, and the
    // passage a comment quotes.
    if (
      (k === "speaker" && (mine.character || theirs.character)) ||
      (k === "from" && "quote" in theirs)
    ) {
      result[k] = same(theirs[k], base[k]) ? mine[k] : theirs[k];
      continue;
    }
    const value = merge(
      base[k],
      mine[k],
      theirs[k],
      [...path, k],
      maps.has(key) ? key : k,
      ctx,
    );
    if (value !== undefined) result[k] = value;
  }
  return result;
}
/** Lists of names and tags: what either side added, without what one removed. */
function mergeSet(base: unknown[], mine: unknown[], theirs: unknown[]) {
  const old = new Set(base),
    a = new Set(mine),
    b = new Set(theirs);
  return [...new Set([...theirs, ...mine])].filter((x) =>
    old.has(x) ? a.has(x) && b.has(x) : true,
  );
}
/** Lists without ids, such as the messages of a chat. Null when they clash. */
function mergeSequence(base: unknown[], mine: unknown[], theirs: unknown[]) {
  const [b, m, t] = [base, mine, theirs].map((list) =>
    list.map((x) => JSON.stringify(x)),
  );
  const hm = gaps(common(b, m), b.length, m.length),
    ht = gaps(common(b, t), b.length, t.length);
  const out: string[] = [];
  let at = 0;
  for (const r of regions(hm, ht)) {
    out.push(...b.slice(at, r.from));
    at = r.to;
    const x = content(r, b, m, r.mine),
      y = content(r, b, t, r.theirs);
    if (!r.theirs.length || same(x, y)) out.push(...x);
    else if (!r.mine.length) out.push(...y);
    else if (r.from === r.to) out.push(...y, ...x);
    else return null;
  }
  out.push(...b.slice(at));
  return out.map((x) => JSON.parse(x) as unknown);
}

const quiet = new Set([...layout, "edited", "speaker"]);
/** Whether a side changed something in an item that is worth keeping. */
function changed(base: unknown, value: unknown): boolean {
  if (same(base, value)) return false;
  if (!plain(base) || !plain(value)) return true;
  return [...new Set([...Object.keys(base), ...Object.keys(value)])].some(
    (k) => !quiet.has(k) && !same(base[k], value[k]),
  );
}
/** Lists of items with ids, such as Codex entries and dialogue lines. */
function mergeItems(
  base: Item[],
  mine: Item[],
  theirs: Item[],
  path: Path,
  ctx: Context,
): Item[] {
  const [b, m, t] = [base, mine, theirs].map(
    (list) => new Map(list.map((x) => [x.id, x])),
  );
  const result = new Map<string, Item>();
  for (const key of new Set([...t.keys(), ...m.keys()])) {
    const old = b.get(key),
      x = m.get(key),
      y = t.get(key),
      at = [...path, "#" + key];
    if (x && y)
      result.set(
        key,
        x === y || same(x, old)
          ? y
          : same(y, old)
            ? x
            : "html" in x || "html" in y
              ? mergeScene(old ?? ({} as Item), x, y, at, ctx)
              : (mergeObject(old ?? {}, x, y, at, "", ctx) as Item),
      );
    else if (!old) result.set(key, (x ?? y)!);
    else if (changed(old, x ?? y)) {
      // Someone still worked on it, so it stays until a writer decides.
      result.set(key, (x ?? y)!);
      ctx.add(gone(at, !!x));
    }
  }
  const order = mergeOrder(
    base.map((x) => x.id),
    mine.map((x) => x.id),
    theirs.map((x) => x.id),
    new Set(result.keys()),
  );
  if (order.clash)
    ctx.add({
      path,
      kind: "order",
      base: written(base.map((x) => x.id)),
      mine: written(mine.map((x) => x.id)),
      theirs: written(theirs.map((x) => x.id)),
    });
  return order.ids.map((key) => result.get(key)!);
}
/** One side deleted an item that the other one changed. */
const gone = (path: Path, mineKept: boolean): Draft => ({
  path,
  kind: "deleted",
  mine: mineKept ? "true" : undefined,
  theirs: mineKept ? undefined : "true",
});
/**
 * The order of the items in `keep`. The side that moved items decides. What
 * only the other side has goes just before its next neighbour, for example
 * after Undo.
 */
function mergeOrder(
  base: readonly string[],
  mine: readonly string[],
  theirs: readonly string[],
  keep: ReadonlySet<string>,
) {
  const m = new Set(mine),
    t = new Set(theirs),
    b = new Set(base);
  const both = (x: string) => keep.has(x) && b.has(x) && m.has(x) && t.has(x);
  const [old, a, c] = [base, mine, theirs].map((list) => list.filter(both));
  const mineMoved = !same(a, old),
    theirsMoved = !same(c, old);
  const [first, second] =
    mineMoved && !theirsMoved ? [mine, theirs] : [theirs, mine];
  const present = new Set(first.filter((x) => keep.has(x)));
  const before = new Map<string | undefined, string[]>();
  let anchor: string | undefined;
  for (let i = second.length - 1; i >= 0; i--) {
    const key = second[i];
    if (present.has(key)) anchor = key;
    else if (keep.has(key)) {
      if (!before.has(anchor)) before.set(anchor, []);
      before.get(anchor)!.push(key);
    }
  }
  const added = (key?: string) => before.get(key)?.reverse() ?? [];
  return {
    ids: [...[...present].flatMap((key) => [...added(key), key]), ...added()],
    clash: mineMoved && theirsMoved && !same(a, c),
  };
}

// Acts, chapters and scenes

const levels = ["chapters", "scenes", ""] as const;
type Node = {
  item: Item;
  level: number;
  /** "" for an act. */
  parent: string;
  children: string[];
};
function nodes(acts: readonly Act[]) {
  const all = new Map<string, Node>();
  const visit = (items: readonly unknown[], level: number, parent: string) =>
    items.map((x) => {
      const item = x as Item;
      const key = level + ":" + item.id;
      const inner = (levels[level] ? item[levels[level]] : []) as unknown[];
      const node: Node = { item, level, parent, children: [] };
      all.set(key, node);
      node.children = visit(inner, level + 1, key);
      return key;
    });
  return { all, top: visit(acts, 0, "") };
}
type Tree = ReturnType<typeof nodes>;
const idOf = (key: string) => key.slice(2);

/**
 * Merges the outline as a tree, so moving a scene on one side and writing in
 * it on the other gives one scene, in its new place, with the new text.
 */
function mergeOutline(
  base: readonly Act[],
  mine: readonly Act[],
  theirs: readonly Act[],
  ctx: Context,
): Act[] {
  const b = nodes(base),
    m = nodes(mine),
    t = nodes(theirs);
  const parents = new Map<string, string>();
  /** Whether a side still worked on this, or on something in it. */
  const worked = (side: Tree, key: string): boolean => {
    const node = side.all.get(key)!,
      old = b.all.get(key);
    if (!old || old.parent !== node.parent) return true;
    if (old.item === node.item) return false;
    const child = levels[node.level];
    return (
      Object.keys({ ...old.item, ...node.item }).some(
        (k) => k !== child && !same(old.item[k], node.item[k]),
      ) ||
      node.children.some((c) => b.all.get(c)?.parent !== key || worked(side, c))
    );
  };
  const keep = (key: string, side: Tree, other: Tree) => {
    parents.set(key, side.all.get(key)!.parent);
    // Its scenes come back with a chapter, unless they live elsewhere now.
    for (const c of side.all.get(key)!.children) {
      if (other.all.has(c) || parents.has(c)) continue;
      // Moved here by one side and deleted by the other.
      const old = b.all.get(c);
      if (old && old.parent !== key)
        ctx.add(gone(["acts", "#" + idOf(c)], side === m));
      keep(c, side, other);
    }
  };
  // Parents come first in the maps, so a chapter is settled before its scenes.
  for (const key of new Set([...t.all.keys(), ...m.all.keys()])) {
    if (parents.has(key)) continue;
    const old = b.all.get(key),
      x = m.all.get(key),
      y = t.all.get(key);
    if (x && y) {
      const from = old?.parent;
      if (x.parent !== y.parent && x.parent !== from && y.parent !== from)
        ctx.add({
          path: ["acts", "#" + idOf(key)],
          kind: "order",
          base: written(from && idOf(from)),
          mine: written(idOf(x.parent)),
          theirs: written(idOf(y.parent)),
        });
      parents.set(key, y.parent === from ? x.parent : y.parent);
    } else {
      const [side, other] = x ? [m, t] : [t, m];
      if (old && !worked(side, key)) continue;
      if (old) ctx.add(gone(["acts", "#" + idOf(key)], !!x));
      keep(key, side, other);
    }
  }
  // Something was moved into a chapter that the other side deleted.
  for (let again = true; again;) {
    again = false;
    for (const parent of parents.values())
      if (parent && !parents.has(parent)) {
        const node =
          m.all.get(parent) ?? t.all.get(parent) ?? b.all.get(parent)!;
        parents.set(parent, node.parent);
        ctx.add(gone(["acts", "#" + idOf(parent)], m.all.has(parent)));
        again = true;
      }
  }
  const members = new Map<string, string[]>();
  for (const [key, parent] of parents) {
    if (!members.has(parent)) members.set(parent, []);
    members.get(parent)!.push(key);
  }
  const build = (parent: string, level: number): Item[] => {
    const here = members.get(parent) ?? [];
    const list = (side: Tree) =>
      parent ? (side.all.get(parent)?.children ?? []) : side.top;
    const [x, y, z] = [list(b), list(m), list(t)];
    const order = mergeOrder(x, y, z, new Set(here));
    if (order.clash)
      ctx.add({
        path: parent
          ? ["acts", "#" + idOf(parent), levels[level - 1]]
          : ["acts"],
        kind: "order",
        base: written(x.map(idOf)),
        mine: written(y.map(idOf)),
        theirs: written(z.map(idOf)),
      });
    const ids = [...new Set([...order.ids, ...here])];
    return ids.map((key) => {
      const old = b.all.get(key)?.item ?? ({} as Item),
        p = m.all.get(key)?.item,
        q = t.all.get(key)?.item;
      const child = levels[level];
      const path = ["acts", "#" + idOf(key)];
      let item: Item;
      if (p && q) {
        if (!child) item = mergeScene(old, p, q, path, ctx);
        else item = mergeObject(old, p, q, path, "", ctx, [child]) as Item;
      } else item = (p ?? q ?? old) as Item;
      if (!child) return item;
      const children = build(key, level + 1);
      const now = item[child] as Item[] | undefined;
      // Deleting the last scenes from both sides leaves an empty one.
      if (!children.length)
        children.push((level ? newScene() : newChapter()) as unknown as Item);
      return now?.length === children.length &&
        now.every((c, i) => c === children[i])
        ? item
        : { ...item, [child]: children };
    });
  };
  const acts = build("", 0) as unknown as Act[];
  return acts.length ? acts : [newAct()];
}
/** A scene, or a draft of one: its text and the format of the text go together. */
function mergeScene(
  base: Item,
  mine: Item,
  theirs: Item,
  path: Path,
  ctx: Context,
): Item {
  if (mine === theirs || same(mine, base) || same(mine, theirs)) return theirs;
  if (same(theirs, base)) return mine;
  const item = mergeObject(base, mine, theirs, path, "", ctx, ["body", "html"]);
  const format = (x: Item) => !!x.html;
  const text = (x: Item) => ({ body: String(x.body ?? ""), html: format(x) });
  const [b, m, t] = [base, mine, theirs].map(text);
  let result = t;
  if (same(t, b) || same(m, t)) result = same(m, t) ? t : m;
  else if (!same(m, b)) {
    if (m.html !== t.html || (b.body && b.html !== m.html))
      ctx.add({
        path: [...path, "body"],
        kind: "value",
        base: written(b),
        mine: written(m),
        theirs: written(t),
      });
    else {
      const merged = mergeText(b.body, m.body, t.body, t.html);
      result = { body: merged.text, html: t.html };
      for (const p of merged.passages)
        ctx.add({
          path: [...path, "body"],
          kind: "passage",
          after: p.after || undefined,
          base: written({ body: p.base, html: t.html }),
          mine: written({ body: p.mine, html: t.html }),
          theirs: written({ body: p.theirs, html: t.html }),
        });
    }
  }
  return { ...item, ...result } as unknown as Item;
}

// The project

/** Puts right what is valid on each side but not together. */
function repair(
  project: Project,
  mine: Project,
  theirs: Project,
  ctx: Context,
) {
  const scenes = project.acts.flatMap((a) =>
    a.chapters.flatMap((c) => c.scenes),
  );
  if (circular(scenes)) {
    const [m, t] = [mine, theirs].map(
      (p) =>
        new Map(
          p.acts.flatMap((a) =>
            a.chapters.flatMap((c) => c.scenes.map((s) => [s.id, s.dependsOn])),
          ),
        ),
    );
    project.acts = project.acts.map((a) => ({
      ...a,
      chapters: a.chapters.map((c) => ({
        ...c,
        scenes: c.scenes.map((s) => {
          const theirDeps = t.get(s.id);
          if (!t.has(s.id) || same(theirDeps ?? [], s.dependsOn ?? []))
            return s;
          clash(
            ctx,
            ["acts", "#" + s.id, "dependsOn"],
            undefined,
            m.get(s.id),
            theirDeps,
          );
          return { ...s, dependsOn: theirDeps };
        }),
      })),
    }));
  }
  const game = project.game;
  if (game && game !== mine.game && game !== theirs.game) {
    // Two writers can choose the same name for the game code.
    const free = (
      list: { id: string; key?: string }[],
      theirs: Set<string>,
    ) => {
      const ids = new Set(list.map((x) => x.id)),
        used = new Set<string>();
      const sorted = [...list].sort(
        (a, b) => Number(theirs.has(b.id)) - Number(theirs.has(a.id)),
      );
      const keys = new Map<string, string>();
      for (const x of sorted) {
        if (!x.key) continue;
        let key = x.key;
        for (let n = 2; used.has(key) || (key !== x.id && ids.has(key)); n++)
          key = x.key.slice(0, 58) + "_" + n;
        used.add(key);
        if (key !== x.key) keys.set(x.id, key);
      }
      return keys.size
        ? list.map((x) => (keys.has(x.id) ? { ...x, key: keys.get(x.id) } : x))
        : list;
    };
    const known = (list?: { id: string }[]) =>
      new Set((list ?? []).map((x) => x.id));
    game.variables = free(
      game.variables,
      known(theirs.game?.variables),
    ) as typeof game.variables;
    game.quests = free(
      game.quests,
      known(theirs.game?.quests),
    ) as typeof game.quests;
    if (game.scenarios && game.scenarios.length > 200)
      game.scenarios = game.scenarios.slice(0, 200);
  }
  // An id may only be used once in the whole project.
  const used = new Set<string>();
  for (const a of project.acts) {
    used.add(a.id);
    for (const c of a.chapters) {
      used.add(c.id);
      for (const s of c.scenes) used.add(s.id);
    }
  }
  for (const list of ["entries", "chats", "snippets"] as const) {
    if (project[list].some((x) => used.has(x.id)))
      (project as Record<string, unknown>)[list] = project[list].map((x) =>
        used.has(x.id) ? { ...x, id: id() } : x,
      );
    for (const x of project[list]) used.add(x.id);
  }
}
/** The scenes that wait for each other in a circle, or for a scene in one. */
function stuck(scenes: readonly Scene[]) {
  if (!scenes.some((s) => s.dependsOn?.length)) return new Set<string>();
  const waits = new Map(scenes.map((s) => [s.id, 0])),
    next = new Map<string, string[]>();
  for (const s of scenes)
    for (const key of s.dependsOn ?? [])
      if (waits.has(key)) {
        waits.set(s.id, waits.get(s.id)! + 1);
        next.set(key, [...(next.get(key) ?? []), s.id]);
      }
  const ready = scenes.filter((s) => !waits.get(s.id)).map((s) => s.id);
  for (const key of ready)
    for (const other of next.get(key) ?? []) {
      const left = waits.get(other)! - 1;
      waits.set(other, left);
      if (!left) ready.push(other);
    }
  for (const key of ready) waits.delete(key);
  return new Set(waits.keys());
}
/** Whether scenes wait for each other in a circle, which a project can't have. */
export const circular = (scenes: readonly Scene[]) => stuck(scenes).size > 0;
/**
 * Takes prerequisites away from the scenes in `from` that would close a circle.
 * Changes them, and answers whether it took any.
 */
export function untangle(scenes: Scene[], from: ReadonlySet<string>) {
  const bad = stuck(scenes);
  const some = scenes.flatMap((s) =>
    from.has(s.id) && bad.has(s.id) && s.dependsOn ? [[s, s.dependsOn]] : [],
  ) as [Scene, string[]][];
  for (const [s] of some) s.dependsOn = [];
  let taken = false;
  for (const [s, keys] of some)
    for (const key of keys) {
      s.dependsOn!.push(key);
      if (!circular(scenes)) continue;
      s.dependsOn!.pop();
      taken = true;
    }
  return taken;
}
/** Gives snapshots of the same scene the same id, so they merge. */
function alignHistory(mine: Project, theirs: Project): Project {
  const byScene = new Map(
    theirs.relationshipHistory?.map((h) => [h.scene, h.id]),
  );
  const list = mine.relationshipHistory;
  if (!list?.some((h) => byScene.has(h.scene) && byScene.get(h.scene) !== h.id))
    return mine;
  return {
    ...mine,
    relationshipHistory: list.map((h) => ({
      ...h,
      id: byScene.get(h.scene) ?? h.id,
    })),
  };
}

/**
 * Merges my changes and theirs since `base`. The project holds everything
 * that fits together and, in `conflicts`, what needs a decision. `conflicts`
 * in the result are the new ones only.
 */
export function merge3(
  base: Project,
  mine: Project,
  theirs: Project,
  by: { author?: string; date?: string } = {},
): Merged {
  const conflicts: Conflict[] = [];
  if (mine === base || same(mine, base)) return { project: theirs, conflicts };
  if (theirs === base || same(theirs, base))
    return { project: mine, conflicts };
  const { author = "", date = new Date().toISOString() } = by;
  const ctx: Context = {
    add(draft) {
      const conflict = JSON.parse(JSON.stringify(draft)) as Draft;
      // The same edits merged twice, for example in two tabs, are one question.
      const key =
        "c" +
        digest([
          conflict.path,
          conflict.kind,
          conflict.mine ?? null,
          conflict.theirs ?? null,
        ]).toString(36);
      if (!conflicts.some((c) => c.id === key))
        conflicts.push({ ...conflict, id: key, author, date });
    },
  };
  // The category list is stored when someone first changes it. Compare both
  // with the defaults, so two writers can make their first change together.
  if (!base.categories && mine.categories && theirs.categories)
    base = { ...base, categories: startingCategories() };
  mine = alignHistory(mine, theirs);
  const merged = mergeObject(base, mine, theirs, [], "", ctx, [
    "acts",
    "conflicts",
  ]) as unknown as Project;
  const project: Project = {
    ...merged,
    acts: same(mine.acts, base.acts)
      ? theirs.acts
      : same(theirs.acts, base.acts)
        ? mine.acts
        : mergeOutline(base.acts, mine.acts, theirs.acts, ctx),
  };
  // A character's name follows its entry, so it is never a question.
  if (
    project.game &&
    project.game !== mine.game &&
    project.game !== theirs.game
  ) {
    project.game = {
      ...project.game,
      lines: project.game.lines.map((l) => ({ ...l })),
    };
    updateCast(project);
  }
  repair(project, mine, theirs, ctx);
  project.acts = uniqueNotes(project.acts);
  // Decided on either side means decided. Records themselves never change.
  const [old, a, b] = [base, mine, theirs].map(
    (p) => new Map(p.conflicts?.map((c) => [c.id, c])),
  );
  const open = [...new Map([...b, ...a]).values()].filter(
    (c) => !old.has(c.id) || (a.has(c.id) && b.has(c.id)),
  );
  const known = new Set(open.map((c) => c.id));
  const all = [...open, ...conflicts.filter((c) => !known.has(c.id))];
  if (all.length) project.conflicts = all;
  else delete project.conflicts;
  return { project, conflicts };
}
/** Like merge3, for changes that must fit without a question, such as Undo. */
export function reconcile(
  base: Project,
  mine: Project,
  theirs: Project,
): Project {
  const { project, conflicts } = merge3(base, mine, theirs);
  if (conflicts.length)
    throw Error("Overlapping edits. Review the newer version before saving.");
  return project;
}
