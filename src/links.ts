import { id, type Entry, type Project } from "../shared/model.ts";

/*
 * One relationship model for the whole app. Links are read from, and written
 * back to, the three places projects already store them, so the AI context,
 * exports and shared-universe sync keep working unchanged:
 *   - entry.relations  → free-form "Relationship" links
 *   - project.connections → family and faction links
 *   - entry.parent     → "Part of" (places and factions inside each other)
 */
export const groups = {
  Personal: ["Relationship"],
  Family: ["Parent", "Partner", "Sibling", "Guardian"],
  Factions: [
    "Member",
    "Leader",
    "Alliance",
    "Rivalry",
    "Treaty",
    "Debt",
    "Betrayal",
  ],
  Places: ["Part of"],
} as const;
export type Group = keyof typeof groups;
const phrases: Record<string, string> = {
  Relationship: "is related to",
  Parent: "is a parent of",
  Partner: "is the partner of",
  Sibling: "is a sibling of",
  Guardian: "is the guardian of",
  Member: "is a member of",
  Leader: "leads",
  Alliance: "is allied with",
  Rivalry: "is a rival of",
  Treaty: "has a treaty with",
  Debt: "owes a debt to",
  Betrayal: "betrayed",
  "Part of": "is part of",
};
export const phrase = (kind: string) =>
  phrases[kind] || "is linked to (" + kind + ")";
export function groupOf(kind: string): Group {
  for (const [g, kinds] of Object.entries(groups))
    if ((kinds as readonly string[]).includes(kind)) return g as Group;
  return "Personal";
}
export const groupColor: Record<Group, string> = {
  Personal: "var(--link-line)",
  Family: "var(--series-1)",
  Factions: "var(--series-3)",
  Places: "var(--series-2)",
};

export type Link = {
  key: string;
  id: string;
  source: string;
  target: string;
  kind: string;
  note: string;
  store: "relation" | "connection" | "parent";
};
export function allLinks(p: Project): Link[] {
  const ids = new Set(p.entries.map((e) => e.id));
  const list: Link[] = [];
  for (const e of p.entries) {
    for (const r of e.relations || [])
      if (ids.has(r.other))
        list.push({
          key: "r:" + e.id + ":" + r.id,
          id: r.id,
          source: e.id,
          target: r.other,
          kind: "Relationship",
          note: r.description,
          store: "relation",
        });
    if (e.parent && ids.has(e.parent))
      list.push({
        key: "p:" + e.id,
        id: e.id,
        source: e.id,
        target: e.parent,
        kind: "Part of",
        note: "",
        store: "parent",
      });
  }
  for (const c of p.connections || [])
    if (ids.has(c.source) && ids.has(c.target))
      list.push({
        key: "c:" + c.id,
        id: c.id,
        source: c.source,
        target: c.target,
        kind: c.kind,
        note: c.note,
        store: "connection",
      });
  return list;
}
/** Would making `child` part of `parent` create a loop? */
export function wouldLoop(p: Project, child: string, parent: string) {
  let next: string | undefined = parent;
  const seen = new Set<string>();
  while (next && !seen.has(next)) {
    if (next === child) return true;
    seen.add(next);
    next = p.entries.find((e) => e.id === next)?.parent;
  }
  return false;
}
export function addLink(
  p: Project,
  l: { source: string; target: string; kind: string; note: string },
) {
  const source = p.entries.find((e) => e.id === l.source);
  if (!source || l.source === l.target) return;
  if (l.kind === "Part of") {
    if (!wouldLoop(p, l.source, l.target)) source.parent = l.target;
  } else if (l.kind === "Relationship")
    (source.relations ??= []).push({
      id: id(),
      other: l.target,
      description: l.note,
    });
  else
    (p.connections ??= []).push({
      id: id(),
      source: l.source,
      target: l.target,
      kind: l.kind,
      note: l.note,
    });
}
export function removeLink(p: Project, l: Link) {
  const source = p.entries.find((e) => e.id === l.source);
  if (l.store === "parent" && source) delete source.parent;
  if (l.store === "relation" && source)
    source.relations = source.relations?.filter((r) => r.id !== l.id);
  if (l.store === "connection")
    p.connections = p.connections?.filter((c) => c.id !== l.id);
}
export function setNote(p: Project, l: Link, note: string) {
  if (l.store === "relation") {
    const r = p.entries
      .find((e) => e.id === l.source)
      ?.relations?.find((r) => r.id === l.id);
    if (r) r.description = note;
  }
  if (l.store === "connection") {
    const c = p.connections?.find((c) => c.id === l.id);
    if (c) c.note = note;
  }
}

const byTitle = new Intl.Collator().compare;
/**
 * Which entries are inside which, worked out once for a whole list. Entries
 * that hold nothing and are inside nothing only count if they are places.
 */
export function nesting(entries: Entry[]) {
  const known = new Set(entries.map((e) => e.id));
  const sorted = entries.toSorted((a, b) => byTitle(a.title, b.title));
  const held = new Map<string, Entry[]>();
  for (const e of sorted)
    if (e.parent && known.has(e.parent)) {
      const siblings = held.get(e.parent);
      if (siblings) siblings.push(e);
      else held.set(e.parent, [e]);
    }
  const nested = (e: Entry) => !!e.parent && known.has(e.parent);
  const places = sorted.filter(
    (e) =>
      /location|place|faction|region|world|city|realm/i.test(e.category) ||
      nested(e) ||
      held.has(e.id),
  );
  /** Every place below the one that holds it, with how deep it is. */
  const rows: { entry: Entry; depth: number }[] = [];
  const listed = new Set<string>();
  const list = (top: Entry) => {
    const next = [{ entry: top, depth: 0 }];
    for (let row = next.pop(); row; row = next.pop()) {
      const { entry, depth } = row;
      if (listed.has(entry.id)) continue;
      listed.add(entry.id);
      rows.push(row);
      for (const e of (held.get(entry.id) ?? []).toReversed())
        next.push({ entry: e, depth: depth + 1 });
    }
  };
  for (const e of places) if (!nested(e)) list(e);
  // Two people can put two places inside each other at the same time. They
  // stay in the list, so that somebody can take them apart.
  for (const e of places) list(e);
  return {
    places,
    rows,
    /** The entry and all it holds, so none of them can hold it. */
    within(key: string) {
      const found = new Set([key]);
      for (const k of found) for (const e of held.get(k) ?? []) found.add(e.id);
      return found;
    },
  };
}

export const title = (p: Project, key: string) =>
  p.entries.find((e) => e.id === key)?.title || "Missing entry";
