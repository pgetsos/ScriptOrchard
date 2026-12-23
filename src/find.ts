import type { Project } from "../shared/model.ts";
import {
  blockTags,
  decodeEntities,
  encodeText,
  noteScan,
  scanHtml,
} from "../shared/text.ts";
import {
  codeName,
  fields,
  type Field,
  type Kind,
  type Label,
  type Target,
} from "./places.ts";
export { fields, kinds } from "./places.ts";
export type { Field, Kind, Target } from "./places.ts";

// The one find and replace engine for Review, Codex renames and the scene
// editor. Rich scene bodies are searched as text: tags and attributes never
// match, and a match may span formatting such as <em>An</em>na.

export type FindOptions = {
  matchCase?: boolean;
  wholeWord?: boolean;
  regex?: boolean;
};
const escape = (s: string) => s.replace(/[.*+?^\x24{}()|[\]\\]/g, "\\$&");
// Letters, digits, combining marks and underscores form a word.
const before = "(?<![\\p{L}\\p{N}\\p{M}_])";
const after = "(?![\\p{L}\\p{N}\\p{M}_])";

/** Compile a query. Throws SyntaxError for an invalid regular expression. */
export function compile(query: string, o: FindOptions = {}) {
  if (!query) return null;
  const source = o.regex ? query : escape(query);
  return new RegExp(
    o.wholeWord ? before + "(?:" + source + ")" + after : source,
    "gu" + (o.matchCase ? "" : "i"),
  );
}
// i18n
const invalid = ["Invalid regular expression"];
/** What is wrong with a pattern, in English. */
export function validate(query: string, o: FindOptions) {
  try {
    compile(query, o);
    return "";
  } catch {
    return invalid[0];
  }
}

/** Calls back with each match that isn't empty, in order, until it says no. */
export function eachMatch(
  text: string,
  re: RegExp,
  found: (m: RegExpExecArray) => void | false,
) {
  re.lastIndex = 0;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    if (!m[0]) {
      re.lastIndex = m.index + (text.codePointAt(m.index)! > 0xffff ? 2 : 1);
      continue;
    }
    const next = re.lastIndex;
    if (found(m) === false) break;
    re.lastIndex = next;
  }
}
export function matchesIn(text: string, re: RegExp) {
  const out: RegExpExecArray[] = [];
  eachMatch(text, re, (m) => void out.push(m));
  return out;
}

/** The replacement for one match. Literal unless regex mode expands $1, $& and $<name>. */
export function expand(
  replacement: string,
  m: RegExpExecArray,
  regex?: boolean,
) {
  if (!regex) return replacement;
  return replacement.replace(
    /\$(\$|&|`|'|<([^>]*)>|\d{1,2})/g,
    (token, key: string, name?: string) => {
      if (key === "$") return "$";
      if (key === "&") return m[0];
      if (key === "`") return m.input.slice(0, m.index);
      if (key === "'") return m.input.slice(m.index + m[0].length);
      if (name !== undefined) return m.groups?.[name] ?? "";
      let n = Number(key);
      if (n >= m.length && key.length === 2) {
        n = Number(key[0]);
        if (n >= 1 && n < m.length) return (m[n] ?? "") + key[1];
        return token;
      }
      return n >= 1 && n < m.length ? (m[n] ?? "") : token;
    },
  );
}

/** The text would grow beyond what a project can hold. */
export class TooLong extends Error {}
/** Adds up the length of replacements, which $` and $' can make enormous. */
function meter(max: number) {
  let size = 0;
  return (value: string) => {
    size += value.length;
    if (size > max) throw new TooLong();
    return value;
  };
}
/** Replace selected matches (all when pick is omitted) in plain text. */
export function replaceText(
  text: string,
  re: RegExp,
  replacement: string,
  o: FindOptions = {},
  pick?: (ordinal: number) => boolean,
  moved?: (move: Move) => void,
  max = Infinity,
) {
  const measured = meter(max);
  let out = "",
    last = 0,
    count = 0,
    ordinal = 0;
  eachMatch(text, re, (m) => {
    if (pick && !pick(ordinal++)) return;
    const value = measured(expand(replacement, m, o.regex));
    out += text.slice(last, m.index) + value;
    last = m.index + m[0].length;
    // The editor counts the start of the first paragraph as one.
    moved?.({ from: m.index + 1, to: last + 1, value });
    count++;
  });
  return { text: count ? out + text.slice(last) : text, count };
}

type Segment = {
  raw: string;
  text?: string;
  at: number;
  /** Beside the running text: in a footnote, or the description of a picture. */
  aside?: "note" | "alt";
};
/**
 * Split HTML into runs of text that read continuously. Inline tags stay inside
 * a run; block tags and line breaks end it. Comments are kept as they are. The
 * text of a footnote is a run of its own, and so is that of a description,
 * while the sentence around a footnote goes on.
 */
function runs(html: string) {
  let main: Segment[] = [],
    current = main;
  const list = [main];
  const start = () => {
    list.push((current = []));
    return current;
  };
  const note = noteScan();
  const segments: Segment[] = [];
  let last = 0;
  // About where the editor would say this text is: letters count once, and so
  // does the start or end of a block.
  let at = 0;
  const skipTo = (to: number) => {
    if (to > last) segments.push({ raw: html.slice(last, to), at });
  };
  scanHtml(
    html,
    (raw, from) => {
      skipTo(from);
      const s: Segment = { raw, text: decodeEntities(raw), at };
      if (note.id) s.aside = "note";
      segments.push(s);
      current.push(s);
      last = from + raw.length;
      if (!note.id) at += s.text!.length;
    },
    (name, closing, raw, from) => {
      skipTo(from);
      last = from + raw.length;
      const inNote = !!note.id;
      note.see(name, closing, raw);
      const alt = name === "img" ? /\salt="([^"]+)"/.exec(raw) : null;
      if (alt) {
        const to = alt.index + alt[0].length - 1,
          text = decodeEntities(alt[1]);
        const s: Segment = { raw: alt[1], text, at, aside: "alt" };
        segments.push({ raw: raw.slice(0, to - alt[1].length), at }, s);
        segments.push({ raw: raw.slice(to), at });
        start().push(s);
        main = start();
        return;
      }
      segments.push({ raw, at });
      if (inNote !== !!note.id) {
        // A note is one sign for the editor.
        if (inNote) at++;
        current = inNote ? main : start();
      }
      if (!blockTags.has(name)) return;
      if (note.id) return void start();
      if (!/^(thead|tbody|tfoot)$/.test(name)) at++;
      if (main.length) main = start();
    },
  );
  skipTo(html.length);
  return { segments, runs: list.filter((r) => r.length) };
}
/** A description as the cleaner takes it, which allows no < and >. */
const encodeAlt = (text: string) =>
  encodeText(text.replaceAll("<", "‹").replaceAll(">", "›")).replaceAll(
    '"',
    "&quot;",
  );
const textOf = (run: Segment[]) => run.map((s) => s.text).join("");

export type TextMatch = {
  ordinal: number;
  text: string;
  before: string;
  after: string;
};
const context = (text: string, start: number, end: number) => ({
  text: text.slice(start, Math.min(end, start + 300)),
  before: text.slice(Math.max(0, start - 48), start).replace(/\s+/g, " "),
  after: text.slice(end, end + 72).replace(/\s+/g, " "),
});

/** Matches in a field value, with surrounding text for previews. */
export function findIn(
  value: string,
  html: boolean,
  re: RegExp,
  limit = Infinity,
) {
  const found: TextMatch[] = [];
  countIn(value, html, re, (m, ordinal) => {
    if (ordinal >= limit) return false;
    const end = m.index + m[0].length;
    found.push({ ordinal, ...context(m.input, m.index, end) });
  });
  return found;
}
/** The number of matches. Calls back with each of them and its number. */
function countIn(
  value: string,
  html: boolean,
  re: RegExp,
  each?: (m: RegExpExecArray, ordinal: number) => void | false,
) {
  let count = 0,
    on = true;
  for (const text of html ? runs(value).runs.map(textOf) : [value]) {
    eachMatch(text, re, (m) => {
      if (each?.(m, count) === false) return (on = false);
      count++;
    });
    if (!on) break;
  }
  return count;
}

type Move = { from: number; to: number; value: string };
/**
 * Replace selected matches in HTML text without touching tags or attributes.
 * A match spanning formatting takes the formatting where it starts. `moved`
 * gets each replacement with its place in the text.
 */
export function replaceInHTML(
  html: string,
  re: RegExp,
  replacement: string,
  o: FindOptions = {},
  pick?: (ordinal: number) => boolean,
  moved?: (move: Move) => void,
  max = Infinity,
) {
  const measured = meter(max);
  const { segments, runs: list } = runs(html);
  let ordinal = 0,
    count = 0;
  for (const run of list) {
    const text = textOf(run);
    const edits: { start: number; end: number; value: string }[] = [];
    eachMatch(text, re, (m) => {
      if (!pick || pick(ordinal)) {
        const start = m.index,
          end = start + m[0].length,
          value = measured(expand(replacement, m, o.regex));
        edits.push({ start, end, value });
        if (!run[0].aside)
          moved?.({ from: run[0].at + start, to: run[0].at + end, value });
      }
      ordinal++;
    });
    if (!edits.length) continue;
    count += edits.length;
    let offset = 0,
      first = 0;
    for (const s of run) {
      const from = offset,
        to = offset + s.text!.length;
      offset = to;
      const next: string[] = [];
      let at = from,
        changed = false;
      // Matches are in order, so those of earlier pieces are done with.
      while (first < edits.length && edits[first].end <= from) first++;
      for (let i = first; i < edits.length && edits[i].start < to; i++) {
        const e = edits[i];
        changed = true;
        next.push(s.text!.slice(at - from, Math.max(e.start, from) - from));
        // The replacement goes where the match starts.
        if (e.start >= from) next.push(e.value);
        at = Math.min(e.end, to);
      }
      if (!changed) continue;
      const text = next.join("") + s.text!.slice(at - from);
      s.raw = s.aside === "alt" ? encodeAlt(text) : encodeText(text);
    }
  }
  return { html: count ? segments.map((s) => s.raw).join("") : html, count };
}

/** Find or replace in one value, choosing the HTML-aware path for rich text. */
export function replaceIn(
  value: string,
  html: boolean,
  re: RegExp,
  replacement: string,
  o: FindOptions = {},
  pick?: (ordinal: number) => boolean,
  moved?: (move: Move) => void,
  max = Infinity,
) {
  if (!html) return replaceText(value, re, replacement, o, pick, moved, max);
  const r = replaceInHTML(value, re, replacement, o, pick, moved, max);
  return { text: r.html, count: r.count };
}

/**
 * Wrap whole-word occurrences of phrases in markup, outside elements that
 * already carry it. Used to restore Codex links and highlights in revised text.
 */
export function wrapPhrases(
  html: string,
  phrases: { text: string; open: string; close: string }[],
  skip = /^<(a|span)\b[^>]*data-codex|^<(a|mark)\b/i,
) {
  const usable = phrases.filter((p) => p.text.trim());
  if (!usable.length) return html;
  const sorted = [...usable].sort((a, b) => b.text.length - a.text.length);
  const re = new RegExp(
    before + "(?:" + sorted.map((p) => escape(p.text)).join("|") + ")" + after,
    "gu",
  );
  const byText = new Map(sorted.map((p) => [p.text, p]));
  const { segments } = runs(html);
  const stack: boolean[] = [];
  const out: string[] = [];
  for (const s of segments) {
    if (s.text === undefined) {
      const m = /^<(\/?)([a-zA-Z][a-zA-Z0-9]*)/.exec(s.raw);
      if (m && !/^(br|hr|img|wbr)$/i.test(m[2])) {
        if (m[1]) stack.pop();
        else if (!s.raw.endsWith("/>")) stack.push(skip.test(s.raw));
      }
      out.push(s.raw);
      continue;
    }
    if (s.aside === "alt" || stack.includes(true)) {
      out.push(s.raw);
      continue;
    }
    let last = 0,
      piece = "";
    for (const m of matchesIn(s.text, re)) {
      const p = byText.get(m[0])!;
      piece +=
        encodeText(s.text.slice(last, m.index)) +
        p.open +
        encodeText(m[0]) +
        p.close;
      last = m.index + m[0].length;
    }
    out.push(last ? piece + encodeText(s.text.slice(last)) : s.raw);
  }
  return out.join("");
}

/** A serialisable snapshot of fields, searchable without the project. */
export type Corpus = Omit<Field, "get" | "set" | "comments"> & {
  value: string;
};
export const corpus = (p: Project, filter?: (f: Field) => boolean): Corpus[] =>
  fields(p)
    .filter((f) => (!filter || filter(f)) && f.get())
    .map(({ get, set: _set, comments: _comments, ...f }) => ({
      ...f,
      value: get(),
    }));

export type Match = TextMatch & {
  id: string;
  field: string;
  kind: Kind;
  label: Label;
  target: Target;
  /** What a pattern puts in its place. */
  becomes?: string;
};
export type Found = {
  /** The first matches, to show. */
  matches: Match[];
  /** Matches in the chosen places, and in every place. */
  total: number;
  counts: Partial<Record<Kind, number>>;
};

/** Either every match except some, or only some. Matches are named by ID. */
export type Selection = { all: boolean; except: ReadonlySet<string> };
export const everything: Selection = { all: true, except: new Set() };
export const isPicked = (s: Selection, match: string) =>
  s.all !== s.except.has(match);
export const countPicked = (s: Selection, total: number) =>
  s.all ? total - s.except.size : s.except.size;
export function toggle(s: Selection, match: string): Selection {
  const except = new Set(s.except);
  if (!except.delete(match)) except.add(match);
  return { ...s, except };
}

/** Runs a job that reports its progress to the end. */
export function finish<T>(job: Generator<number, T>) {
  let step = job.next();
  while (!step.done) step = job.next();
  return step.value;
}
export type SearchOptions = {
  limit?: number;
  /** Places to look. Others are only counted. */
  kinds?: ReadonlySet<Kind>;
  replacement?: string;
};
/** Searches field by field and yields the share that is done. */
export function* searching(
  list: Corpus[],
  query: string,
  o: FindOptions,
  { limit = 2000, kinds, replacement }: SearchOptions = {},
): Generator<number, Found> {
  const re = compile(query, o);
  const found: Found = { matches: [], total: 0, counts: {} };
  if (!re) return found;
  const { matches, counts } = found;
  const size = list.reduce((n, f) => n + f.value.length, 1);
  let read = 0;
  for (const f of list) {
    const chosen = !kinds || kinds.has(f.kind);
    const n = countIn(f.value, f.html, re, (m, ordinal) => {
      if (!chosen || matches.length >= limit) return;
      matches.push({
        ordinal,
        ...context(m.input, m.index, m.index + m[0].length),
        id: f.key + "#" + ordinal,
        field: f.key,
        kind: f.kind,
        label: f.label,
        target: f.target,
        ...(replacement !== undefined && o.regex
          ? { becomes: expand(replacement, m, true).slice(0, 300) }
          : {}),
      });
    });
    if (n) counts[f.kind] = (counts[f.kind] ?? 0) + n;
    if (chosen) found.total += n;
    read += f.value.length;
    yield read / size;
  }
  return found;
}
export const search = (
  list: Corpus[],
  query: string,
  o: FindOptions,
  limit?: number,
) => finish(searching(list, query, o, { limit }));

type Edit = { key: string; before: string; after: string; count: number };
type Quote = { quote: string; from: number };
type Follow = { body: string; id: string; before: Quote; after: Quote };
/** Everything a replacement changes, worked out before anything does. */
export type Plan = {
  edits: Edit[];
  /** Comments keep the passage they are about. */
  comments: Follow[];
  count: number;
  /** Matches that stay, as the new text isn't allowed there. */
  refused: number;
};
export type ReplaceOptions = {
  selection?: Selection;
  filter?: (f: Field) => boolean;
};

/** Where a comment's passage is after some of the text was replaced. */
function follow(value: string, html: boolean, moves: Move[], old: Quote) {
  let start = -1;
  const near = (at: number) => Math.abs(at - old.from);
  const texts = html
    ? runs(value).runs.map((run) => ({ text: textOf(run), at: run[0].at }))
    : [{ text: value, at: 1 }];
  let text = "",
    base = 0;
  for (const run of texts)
    for (
      let i = run.text.indexOf(old.quote);
      i >= 0;
      i = run.text.indexOf(old.quote, i + 1)
    )
      if (start < 0 || near(run.at + i) < near(start)) {
        start = run.at + i;
        text = run.text;
        base = run.at;
      }
  if (start < 0) return old;
  const end = start + old.quote.length;
  let quote = "",
    at = start,
    shift = 0;
  for (const { from, to, value } of moves) {
    if (from >= end) break;
    if (to <= start) {
      shift += value.length - (to - from);
      continue;
    }
    quote += text.slice(at - base, Math.max(at, from) - base);
    // The new text goes where the old one started, which can be before.
    if (from >= start || to >= end) quote += value;
    if (from < start) shift += (to >= end ? 0 : value.length) + from - start;
    at = Math.min(to, end);
  }
  quote += text.slice(at - base, end - base);
  if (!shift && quote === old.quote) return old;
  return { quote: quote || old.quote, from: start + shift };
}

/** Works out a replacement and yields the share that is done. */
export function* planning(
  p: Project,
  query: string,
  o: FindOptions,
  replacement: string,
  { selection = everything, filter }: ReplaceOptions = {},
): Generator<number, Plan> {
  const plan: Plan = { edits: [], comments: [], count: 0, refused: 0 };
  const re = compile(query, o);
  if (!re) return plan;
  const wanted = selection.all
    ? undefined
    : new Set(
        [...selection.except].map((id) => id.slice(0, id.lastIndexOf("#"))),
      );
  const all = fields(p).filter(
    (f) => (!filter || filter(f)) && (!wanted || wanted.has(f.key)),
  );
  const taken = {
    variables: new Set(p.game?.variables.flatMap((v) => [v.id, v.key])),
    quests: new Set(p.game?.quests.flatMap((q) => [q.id, q.key])),
    starts: new Set(p.game?.lines.map((l) => l.entry?.trim())),
  };
  const size = all.reduce((n, f) => n + f.get().length, 1);
  let read = 0;
  for (const f of all) {
    const before = f.get();
    read += before.length;
    if (!before) continue;
    const quoting = f.comments?.filter((n) => n.quote) ?? [];
    const moves: Move[] = [];
    const pick =
      selection.all && !selection.except.size
        ? undefined
        : (i: number) => isPicked(selection, f.key + "#" + i);
    let after: { text: string; count: number } | undefined;
    try {
      after = replaceIn(
        before,
        f.html,
        re,
        replacement,
        o,
        pick,
        quoting.length ? (move) => void moves.push(move) : undefined,
        // Markup adds to the length, so leave some room.
        (f.max ?? Infinity) * 0.9,
      );
    } catch (e) {
      if (!(e instanceof TooLong)) throw e;
    }
    const names = f.unique && taken[f.unique];
    const name = after?.text.trim() ?? "";
    if (
      !after ||
      after.text.length > (f.max ?? Infinity) ||
      (names &&
        after.count > 0 &&
        after.text !== before &&
        (names.has(name) ||
          (f.unique === "starts" ? !name : !codeName.test(after.text))))
    ) {
      countIn(before, f.html, re, (_, i) => {
        if (!pick || pick(i)) plan.refused++;
      });
      yield read / size;
      continue;
    }
    if (after.count) {
      names?.add(name);
      plan.count += after.count;
      plan.edits.push({
        key: f.key,
        before,
        after: after.text,
        count: after.count,
      });
      for (const { id, quote, from } of quoting) {
        const old = { quote, from },
          next = follow(before, f.html, moves, old);
        if (next !== old)
          plan.comments.push({ body: f.key, id, before: old, after: next });
      }
    }
    yield read / size;
  }
  return plan;
}

/**
 * Carries out a plan. A text that changed since is left as it is now, and
 * counted. With `dry`, only counts.
 */
export function carryOut(p: Project, plan: Plan, dry = false) {
  const now = new Map(fields(p).map((f) => [f.key, f]));
  const done = new Map<string, Edit>();
  let count = 0,
    skipped = 0;
  for (const edit of plan.edits) {
    const f = now.get(edit.key);
    if (f?.get() !== edit.before) {
      skipped++;
      continue;
    }
    count += edit.count;
    if (dry) continue;
    f.set(edit.after);
    done.set(edit.key, edit);
  }
  if (dry) return { count, skipped };
  for (const { body, id, before, after } of plan.comments) {
    const comment =
      done.has(body) &&
      now
        .get(body)
        ?.comments?.find((n) => n.id === id && n.quote === before.quote);
    if (comment) Object.assign(comment, after);
  }
  // Keep translations current when their source and text changed together.
  const sources: [{ translatedFrom?: Record<string, string> }, string][] = [];
  for (const l of p.game?.lines || []) {
    sources.push([l, "line:" + l.id]);
    for (const c of l.choices) sources.push([c, "choice:" + c.id]);
  }
  for (const [x, k] of sources) {
    const source = done.get(k + ":text");
    if (!source || !x.translatedFrom) continue;
    for (const lang of Object.keys(x.translatedFrom))
      if (
        x.translatedFrom[lang] === source.before &&
        done.has(k + ":tr:" + lang)
      )
        x.translatedFrom[lang] = source.after;
  }
  return { count, skipped };
}

/**
 * Plan and carry out at once. With selected, only those match IDs change, and
 * fields whose text differs from expected (the searched snapshot) are skipped.
 */
export function replaceAll(
  p: Project,
  query: string,
  o: FindOptions,
  replacement: string,
  options: {
    selected?: Set<string>;
    expected?: Map<string, string>;
    filter?: (f: Field) => boolean;
  } = {},
) {
  const { selected, expected, filter } = options;
  let skipped = 0;
  const plan = finish(
    planning(p, query, o, replacement, {
      selection: selected && { all: false, except: selected },
      filter(f) {
        if (filter && !filter(f)) return false;
        const same = !expected?.has(f.key) || expected.get(f.key) === f.get();
        if (!same) skipped++;
        return same;
      },
    }),
  );
  return { count: carryOut(p, plan).count, skipped };
}

/** Rename a Codex entry and replace its old name as a whole word everywhere else. */
export const renameOptions: FindOptions = { matchCase: true, wholeWord: true };
export const renameFilter = (entry: string) => (f: Pick<Field, "key">) =>
  f.key !== "entry:" + entry + ":title";
export function setName(p: Project, entry: string, name: string) {
  const e = p.entries.find((x) => x.id === entry);
  if (!e) return;
  e.title = name;
  e.edited = new Date().toISOString();
}
export function rename(
  p: Project,
  entry: string,
  name: string,
  selected?: Set<string>,
  expected?: Map<string, string>,
) {
  const old = p.entries.find((x) => x.id === entry)?.title;
  if (old === undefined || !name.trim()) return { count: 0, skipped: 0 };
  setName(p, entry, name);
  if (!old.trim() || old === name) return { count: 0, skipped: 0 };
  return replaceAll(p, old, renameOptions, name, {
    selected,
    expected,
    filter: renameFilter(entry),
  });
}
