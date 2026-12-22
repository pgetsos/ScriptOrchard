import { diffChars } from "diff";
import type { Project } from "./model.ts";
import { startingCategories } from "./categories.ts";
import { changeWords } from "./dictionary.ts";
const same = (a: unknown, b: unknown) =>
  JSON.stringify(a) === JSON.stringify(b);
function edits(base: string, value: string) {
  let pos = 0;
  const changes: { start: number; end: number; text: string }[] = [];
  for (const part of diffChars(base, value, { timeout: 100 }) ?? fail()) {
    if (!part.added && !part.removed) {
      pos += part.value.length;
      continue;
    }
    let change = changes.at(-1);
    if (!change || change.end !== pos) {
      change = { start: pos, end: pos, text: "" };
      changes.push(change);
    }
    if (part.removed) change.end = pos += part.value.length;
    else change.text += part.value;
  }
  return changes;
}
function fail(): never {
  throw Error("Overlapping edits. Review the newer version before saving.");
}
function merge(base: any, local: any, remote: any, key = ""): any {
  if (same(local, base)) return remote;
  if (same(remote, base) || same(local, remote)) return local;
  // Independent Codex edits both stamp the entry, including legacy entries
  // that have no timestamp yet. Content still follows normal conflict rules.
  if (
    key === "edited" &&
    typeof local === "string" &&
    typeof remote === "string"
  ) {
    const a = Date.parse(local),
      b = Date.parse(remote);
    if (Number.isFinite(a) && Number.isFinite(b))
      return a >= b ? local : remote;
  }
  if ([base, local, remote].every((x) => typeof x === "string")) {
    if (
      ![
        "body",
        "summary",
        "text",
        "title",
        "description",
        "threads",
        "beats",
        "objectives",
        "requirements",
        "rewards",
      ].includes(key)
    )
      fail();
    const changes = edits(base, local);
    for (const r of edits(base, remote)) {
      if (changes.some((l) => same(l, r))) continue;
      if (
        changes.some(
          (l) => r.start === l.start || (r.start < l.end && r.end > l.start),
        )
      )
        fail();
      changes.push(r);
    }
    return changes
      .sort((a, b) => b.start - a.start)
      .reduce(
        (s, c) => s.slice(0, c.start) + c.text + s.slice(c.end),
        base as string,
      );
  }
  // A choice in Settings, so the writer who saves last decides.
  if (key === "proofLanguages") return local;
  if (key === "dictionary") {
    // Single words: keep what either writer added and drop what either removed.
    const [old, mine, theirs] = [base, local, remote].map(
      (x) => (x ?? []) as string[],
    );
    const removed = old.filter((w) => !mine.includes(w) || !theirs.includes(w));
    return changeWords([], {
      add: [...mine, ...theirs].filter((w) => !removed.includes(w)),
    });
  }
  if (
    Array.isArray(local) &&
    Array.isArray(remote) &&
    (!base || Array.isArray(base))
  ) {
    base ??= [];
    if (![...base, ...local, ...remote].every((r) => typeof r?.id === "string"))
      fail();
    const ids = (a: any[]) => a.map((x) => x.id);
    const common = ids(base).filter((x) =>
      [local, remote].every((a) => a.some((r: any) => r.id === x)),
    );
    const order = (a: any[]) => ids(a).filter((x) => common.includes(x));
    if (
      !same(order(local), common) &&
      !same(order(remote), common) &&
      !same(order(local), order(remote))
    )
      fail();
    // Keep the side that reordered existing items. Restore additions from
    // the other side just before their next surviving neighbour (e.g. Undo).
    const [primary, secondary] = same(order(local), common)
      ? [ids(remote), ids(local)]
      : [ids(local), ids(remote)];
    const present = new Set(primary);
    const before = new Map<string | undefined, string[]>();
    let anchor: string | undefined;
    for (const id of secondary.reverse()) {
      if (present.has(id)) anchor = id;
      else {
        if (!before.has(anchor)) before.set(anchor, []);
        before.get(anchor)!.push(id);
      }
    }
    const additions = (id?: string) => before.get(id)?.reverse() ?? [];
    const keys = primary
      .flatMap((id) => [...additions(id), id])
      .concat(additions());
    return keys
      .map((id) => {
        const find = (a: any[]) => a.find((x) => x.id === id);
        return merge(find(base), find(local), find(remote));
      })
      .filter(Boolean);
  }
  if (
    [base, local, remote].every(
      (x) => x && typeof x === "object" && !Array.isArray(x),
    )
  ) {
    return Object.fromEntries(
      [
        ...new Set([
          ...Object.keys(base),
          ...Object.keys(local),
          ...Object.keys(remote),
        ]),
      ].map((k) => [k, merge(base[k], local[k], remote[k], k)]),
    );
  }
  return fail();
}
export function reconcile(
  base: Project,
  local: Project,
  remote: Project,
): Project {
  // The category list is stored when someone first changes it. Compare both
  // with the defaults, so two writers can make their first change together.
  if (!base.categories && local.categories && remote.categories)
    base = { ...base, categories: startingCategories() };
  const p = merge(base, local, remote) as Project;
  const ids = p.acts.flatMap((a) =>
    a.chapters.flatMap((c) => c.scenes.map((s) => s.id)),
  );
  if (
    p.acts.some(
      (a) => !a.chapters.length || a.chapters.some((c) => !c.scenes.length),
    ) ||
    !ids.length ||
    new Set(ids).size !== ids.length
  )
    fail();
  return p;
}
