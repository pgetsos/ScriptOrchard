import type { Entry } from "../shared/model.ts";

// Finds Codex names and aliases in text without compiling a pattern per entry
// and scene. Matching follows mentions() in server/model.ts: case-insensitive
// and whole words by Unicode letters and digits. Text is scanned once, word by
// word, and each word start is looked up by its first word. A matcher is
// rebuilt only when entry names or aliases change.

type Named = Pick<Entry, "id" | "title" | "aliases">;
type Hit = { name: string; start: number; end: number };
const escape = (s: string) => s.replace(/[.*+?^\x24{}()|[\]\\]/g, "\\$&");
const wordChar = /^[\p{L}\p{N}]/u;
const firstWord = /^[\p{L}\p{N}]+/u;

export function namesKey(entries: readonly Named[]) {
  let key = "";
  for (const e of entries)
    key +=
      e.id +
      "\u0001" +
      e.title +
      "\u0001" +
      e.aliases.join("\u0002") +
      "\u0003";
  return key;
}
const pattern = (names: string[]) =>
  names.length
    ? new RegExp(
        "(?<![\\p{L}\\p{N}])(?:" +
          [...names]
            .sort((a, b) => b.length - a.length)
            .map(escape)
            .join("|") +
          ")(?![\\p{L}\\p{N}])",
        "giu",
      )
    : null;

export class NameMatcher {
  readonly key: string;
  private owners = new Map<string, string[]>();
  // Names by their first word, longest first.
  private byFirst = new Map<string, string[]>();
  // Names that start with punctuation are found with an expression.
  private odd: RegExp | null;
  private full?: RegExp | null;
  private found = new Map<string, string[]>();
  constructor(entries: readonly Named[], key = namesKey(entries)) {
    this.key = key;
    for (const e of entries)
      for (const name of [e.title, ...e.aliases]) {
        if (!name.trim()) continue;
        const lower = name.toLowerCase();
        const list = this.owners.get(lower) ?? [];
        if (!list.includes(e.id)) list.push(e.id);
        this.owners.set(lower, list);
      }
    const odd: string[] = [];
    for (const lower of this.owners.keys()) {
      const first = firstWord.exec(lower)?.[0];
      if (!first) {
        odd.push(lower);
        continue;
      }
      const list = this.byFirst.get(first) ?? [];
      list.push(lower);
      this.byFirst.set(first, list);
    }
    for (const list of this.byFirst.values())
      list.sort((a, b) => b.length - a.length);
    this.odd = pattern(odd);
  }
  get empty() {
    return !this.owners.size;
  }
  /** Every whole-word occurrence, longest name first at each position. */
  private hits(text: string) {
    const out: Hit[] = [];
    if (!text || !this.owners.size) return out;
    const lower = text.toLowerCase();
    if (lower.length !== text.length) {
      // Rare case mappings change lengths; fall back to one expression.
      this.full ??= pattern([...this.owners.keys()]);
      return this.scan(text, this.full!, true);
    }
    for (const m of lower.matchAll(/[\p{L}\p{N}]+/gu)) {
      const list = this.byFirst.get(m[0]);
      if (!list) continue;
      for (const name of list) {
        const end = m.index + name.length;
        if (
          lower.startsWith(name, m.index) &&
          !wordChar.test(lower.slice(end, end + 2))
        )
          out.push({ name, start: m.index, end });
      }
    }
    if (this.odd) {
      out.push(...this.scan(text, this.odd, false));
      out.sort((a, b) => a.start - b.start || b.end - a.end);
    }
    return out;
  }
  private scan(text: string, re: RegExp, nested: boolean) {
    const out: Hit[] = [];
    re.lastIndex = 0;
    for (let m = re.exec(text); m; m = re.exec(text)) {
      const name = m[0].toLowerCase();
      out.push({ name, start: m.index, end: m.index + m[0].length });
      // Shorter names at the same start, e.g. "Mara" in "Mara Vale".
      if (nested)
        for (const other of this.owners.keys())
          if (
            other.length < name.length &&
            name.startsWith(other) &&
            !wordChar.test(name.slice(other.length, other.length + 2))
          )
            out.push({
              name: other,
              start: m.index,
              end: m.index + other.length,
            });
      re.lastIndex = m.index + 1;
    }
    return out;
  }
  /** IDs of entries named in the text. Results are cached per text. */
  find(text: string): string[] {
    const cached = this.found.get(text);
    if (cached) return cached;
    const ids = new Set<string>();
    for (const h of this.hits(text))
      for (const id of this.owners.get(h.name) ?? []) ids.add(id);
    if (this.found.size > 4000)
      this.found.delete(this.found.keys().next().value as string);
    const list = [...ids];
    this.found.set(text, list);
    return list;
  }
  /** Whole-word occurrences per entry ID. A name and its alias at the same place count once. */
  count(text: string) {
    const counts = new Map<string, number>();
    const seen = new Set<string>();
    for (const h of this.hits(text))
      for (const id of this.owners.get(h.name) ?? []) {
        const at = id + "@" + h.start;
        if (seen.has(at)) continue;
        seen.add(at);
        counts.set(id, (counts.get(id) ?? 0) + 1);
      }
    return counts;
  }
  /** Longest non-overlapping matches, for highlighting. */
  ranges(text: string) {
    const out: { start: number; end: number; ids: string[] }[] = [];
    let after = 0;
    for (const h of this.hits(text)) {
      if (h.start < after) continue;
      const ids = this.owners.get(h.name);
      if (!ids) continue;
      out.push({ start: h.start, end: h.end, ids });
      after = h.end;
    }
    return out;
  }
}

const byList = new WeakMap<readonly Named[], NameMatcher>();
const recent: NameMatcher[] = [];
/** A shared matcher for these entries, reused while names stay the same. */
export function nameMatcher(entries: readonly Named[]) {
  const known = byList.get(entries);
  if (known) return known;
  const key = namesKey(entries);
  let matcher = recent.find((m) => m.key === key);
  if (!matcher) {
    matcher = new NameMatcher(entries, key);
    recent.unshift(matcher);
    recent.length = Math.min(recent.length, 4);
  }
  byList.set(entries, matcher);
  return matcher;
}

/** Entries written as [[Name]] in a scene body. */
export function wikiLinked<T extends Named>(
  entries: readonly T[],
  body: string,
) {
  if (!body.includes("[[")) return [];
  const lower = body.toLowerCase();
  return entries.filter((e) =>
    [e.title, ...e.aliases].some(
      (k) => k && lower.includes("[[" + k.toLowerCase() + "]]"),
    ),
  );
}
