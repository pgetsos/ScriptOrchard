import { outline, type Project } from "../shared/model.ts";
import { blockTags, decodeEntities, encodeText } from "../shared/text.ts";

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
export function validate(query: string, o: FindOptions) {
  try {
    compile(query, o);
    return "";
  } catch {
    return "Invalid regular expression";
  }
}

/** Non-empty matches in order. Empty matches (e.g. /a*\/) are skipped. */
export function matchesIn(text: string, re: RegExp, limit = 100000) {
  const out: RegExpExecArray[] = [];
  re.lastIndex = 0;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    if (!m[0]) {
      re.lastIndex = m.index + (text.codePointAt(m.index)! > 0xffff ? 2 : 1);
      continue;
    }
    out.push(m);
    if (out.length >= limit) break;
  }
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

/** Replace selected matches (all when pick is omitted) in plain text. */
export function replaceText(
  text: string,
  re: RegExp,
  replacement: string,
  o: FindOptions = {},
  pick?: (ordinal: number) => boolean,
) {
  let out = "",
    last = 0,
    count = 0;
  matchesIn(text, re).forEach((m, i) => {
    if (pick && !pick(i)) return;
    out += text.slice(last, m.index) + expand(replacement, m, o.regex);
    last = m.index + m[0].length;
    count++;
  });
  return { text: count ? out + text.slice(last) : text, count };
}

type Segment = { raw: string; text?: string };
const token =
  /<!--[\s\S]*?-->|<(\/?)([a-zA-Z][a-zA-Z0-9]*)(?:[^>"']|"[^"]*"|'[^']*')*>/g;
/**
 * Split HTML into runs of text that read continuously. Inline tags stay inside
 * a run; block tags and line breaks end it.
 */
function runs(html: string) {
  const list: Segment[][] = [[]];
  const segments: Segment[] = [];
  let last = 0;
  const text = (raw: string) => {
    if (!raw) return;
    const s = { raw, text: decodeEntities(raw) };
    segments.push(s);
    list.at(-1)!.push(s);
  };
  for (const m of html.matchAll(token)) {
    text(html.slice(last, m.index));
    segments.push({ raw: m[0] });
    if (m[2] && blockTags.has(m[2].toLowerCase()) && list.at(-1)!.length)
      list.push([]);
    last = m.index + m[0].length;
  }
  text(html.slice(last));
  return { segments, runs: list.filter((r) => r.length) };
}

export type TextMatch = {
  ordinal: number;
  text: string;
  before: string;
  after: string;
};
const context = (text: string, start: number, end: number) => ({
  text: text.slice(start, end),
  before: text.slice(Math.max(0, start - 48), start).replace(/\s+/g, " "),
  after: text.slice(end, end + 72).replace(/\s+/g, " "),
});

/** Matches in a field value, with surrounding text for previews. */
export function findIn(
  value: string,
  html: boolean,
  re: RegExp,
  limit = 100000,
) {
  const found: TextMatch[] = [];
  const texts = html
    ? runs(value).runs.map((run) => run.map((s) => s.text).join(""))
    : [value];
  for (const text of texts)
    for (const m of matchesIn(text, re, limit - found.length)) {
      found.push({
        ordinal: found.length,
        ...context(text, m.index, m.index + m[0].length),
      });
      if (found.length >= limit) return found;
    }
  return found;
}

/**
 * Replace selected matches in HTML text without touching tags or attributes.
 * A match spanning formatting takes the formatting where it starts.
 */
export function replaceInHTML(
  html: string,
  re: RegExp,
  replacement: string,
  o: FindOptions = {},
  pick?: (ordinal: number) => boolean,
) {
  const { segments, runs: list } = runs(html);
  let ordinal = 0,
    count = 0;
  for (const run of list) {
    const text = run.map((s) => s.text).join("");
    const edits: { start: number; end: number; value: string }[] = [];
    for (const m of matchesIn(text, re)) {
      if (!pick || pick(ordinal))
        edits.push({
          start: m.index,
          end: m.index + m[0].length,
          value: expand(replacement, m, o.regex),
        });
      ordinal++;
    }
    if (!edits.length) continue;
    count += edits.length;
    let offset = 0;
    for (const s of run) {
      const from = offset,
        to = offset + s.text!.length;
      offset = to;
      let next = "",
        at = from,
        changed = false;
      for (const e of edits) {
        if (e.start >= to || e.end <= from) continue;
        changed = true;
        next += s.text!.slice(at - from, Math.max(e.start, from) - from);
        // The replacement goes where the match starts.
        if (e.start >= from) next += e.value;
        at = Math.min(e.end, to);
      }
      if (!changed) continue;
      s.raw = encodeText(next + s.text!.slice(at - from));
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
) {
  if (!html) return replaceText(value, re, replacement, o, pick);
  const r = replaceInHTML(value, re, replacement, o, pick);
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
    if (stack.includes(true)) {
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

export type Kind =
  "Scenes" | "Planning" | "Codex" | "Snippets" | "World" | "Dialogue";
export const kinds: Kind[] = [
  "Scenes",
  "Planning",
  "Codex",
  "Snippets",
  "World",
  "Dialogue",
];
export type Target = {
  type:
    | "project"
    | "act"
    | "chapter"
    | "scene"
    | "entry"
    | "snippet"
    | "event"
    | "map"
    | "promise"
    | "line";
  id: string;
};
export type Field = {
  key: string;
  kind: Kind;
  label: string;
  html: boolean;
  target: Target;
  get: () => string;
  set: (value: string) => void;
};

/** Every searchable text in a project, in reading order. */
export function fields(p: Project): Field[] {
  const list: Field[] = [];
  const add = (
    o: any,
    prop: string,
    key: string,
    kind: Kind,
    label: string,
    target: Target,
    html = false,
  ) => {
    if (typeof o?.[prop] !== "string") return;
    list.push({
      key,
      kind,
      label,
      html,
      target,
      get: () => o[prop],
      set: (v) => (o[prop] = v),
    });
  };
  const entryIds = new Set(p.entries.map((e) => e.id));
  add(p, "title", "project:title", "Planning", "Project title", {
    type: "project",
    id: "",
  });
  for (const a of p.acts) {
    add(a, "title", "act:" + a.id + ":title", "Planning", "Act title", {
      type: "act",
      id: a.id,
    });
  }
  let n = 0;
  for (const a of p.acts)
    for (const c of a.chapters) {
      n++;
      const where = { type: "chapter" as const, id: c.id };
      add(
        c,
        "title",
        "chapter:" + c.id + ":title",
        "Planning",
        "Chapter " + n + " · Title",
        where,
      );
      add(
        c,
        "recap",
        "chapter:" + c.id + ":recap",
        "Planning",
        "Chapter " + n + " · Recap",
        where,
      );
    }
  for (const r of outline(p)) {
    const x = r.scene,
      name =
        r.n + "." + (r.si + 1) + " " + (x.title.trim() || "Untitled scene"),
      where = { type: "scene" as const, id: x.id };
    add(
      x,
      "title",
      "scene:" + x.id + ":title",
      "Scenes",
      name + " · Title",
      where,
    );
    add(x, "body", "scene:" + x.id + ":body", "Scenes", name, where, x.html);
    add(
      x,
      "summary",
      "scene:" + x.id + ":summary",
      "Scenes",
      name + " · Summary",
      where,
    );
    for (const [prop, title] of [
      ["beats", "Beats"],
      ["threads", "Plot threads"],
      ["labels", "Labels"],
    ])
      add(
        x,
        prop,
        "scene:" + x.id + ":" + prop,
        "Planning",
        name + " · " + title,
        where,
      );
    // A location may hold an entry ID instead of a name.
    if (x.location && !entryIds.has(x.location))
      add(
        x,
        "location",
        "scene:" + x.id + ":location",
        "Planning",
        name + " · Location",
        where,
      );
  }
  for (const e of p.entries) {
    const name = e.title || "Untitled entry",
      where = { type: "entry" as const, id: e.id },
      k = "entry:" + e.id + ":";
    add(e, "title", k + "title", "Codex", name + " · Name", where);
    e.aliases.forEach((_, i) =>
      add(
        e.aliases,
        String(i),
        k + "alias:" + i,
        "Codex",
        name + " · Alias",
        where,
      ),
    );
    e.tags.forEach((_, i) =>
      add(e.tags, String(i), k + "tag:" + i, "Codex", name + " · Tag", where),
    );
    add(e, "body", k + "body", "Codex", name + " · Description", where);
    add(e, "voice", k + "voice", "Codex", name + " · Voice", where);
    for (const f of e.fields || [])
      add(
        f,
        "value",
        k + "field:" + f.id,
        "Codex",
        name + " · " + (f.name || "Field"),
        where,
      );
    for (const f of e.knowledge || [])
      add(
        f,
        "body",
        k + "knowledge:" + f.id,
        "Codex",
        name + " · Learned fact",
        where,
      );
    for (const f of e.progression || [])
      add(
        f,
        "body",
        k + "progression:" + f.id,
        "Codex",
        name + " · Turning point",
        where,
      );
    for (const f of e.relations || [])
      add(
        f,
        "description",
        k + "relation:" + f.id,
        "Codex",
        name + " · Relationship",
        where,
      );
  }
  const title = (key: string) =>
    p.entries.find((e) => e.id === key)?.title || "?";
  for (const c of p.connections || [])
    add(
      c,
      "note",
      "connection:" + c.id + ":note",
      "Codex",
      title(c.source) + " → " + title(c.target) + " · Relationship note",
      { type: "entry", id: c.source },
    );
  for (const x of p.snippets) {
    const where = { type: "snippet" as const, id: x.id },
      name = x.title || "Untitled snippet";
    add(
      x,
      "title",
      "snippet:" + x.id + ":title",
      "Snippets",
      name + " · Title",
      where,
    );
    add(x, "body", "snippet:" + x.id + ":body", "Snippets", name, where);
  }
  for (const x of p.events || []) {
    const where = { type: "event" as const, id: x.id };
    add(
      x,
      "title",
      "event:" + x.id + ":title",
      "World",
      "Timeline · " + (x.title || "Event"),
      where,
    );
    add(
      x,
      "body",
      "event:" + x.id + ":body",
      "World",
      "Timeline · " + (x.title || "Event") + " · Notes",
      where,
    );
  }
  for (const x of p.promises || [])
    add(
      x,
      "title",
      "promise:" + x.id + ":title",
      "Planning",
      "Setup and payoff · " + (x.title || "Untitled"),
      { type: "promise", id: x.id },
    );
  for (const x of p.maps || [])
    add(
      x,
      "title",
      "map:" + x.id + ":title",
      "World",
      "Map · " + (x.title || "Untitled"),
      { type: "map", id: x.id },
    );
  for (const l of p.game?.lines || []) {
    const where = { type: "line" as const, id: l.id },
      who = l.speaker || "Narration";
    add(
      l,
      "speaker",
      "line:" + l.id + ":speaker",
      "Dialogue",
      who + " · Speaker",
      where,
    );
    add(l, "text", "line:" + l.id + ":text", "Dialogue", who, where);
    for (const lang of Object.keys(l.translations))
      add(
        l.translations,
        lang,
        "line:" + l.id + ":tr:" + lang,
        "Dialogue",
        who + " · " + lang,
        where,
      );
    for (const c of l.choices) {
      add(
        c,
        "text",
        "choice:" + c.id + ":text",
        "Dialogue",
        who + " · Choice",
        where,
      );
      for (const lang of Object.keys(c.translations))
        add(
          c.translations,
          lang,
          "choice:" + c.id + ":tr:" + lang,
          "Dialogue",
          who + " · Choice · " + lang,
          where,
        );
    }
  }
  return list;
}

/** A serialisable snapshot of fields, searchable without the project. */
export type Corpus = Omit<Field, "get" | "set"> & { value: string };
export const corpus = (p: Project, filter?: (f: Field) => boolean): Corpus[] =>
  fields(p)
    .filter((f) => (!filter || filter(f)) && f.get())
    .map(({ get, set: _set, ...f }) => ({ ...f, value: get() }));

export type Match = TextMatch & {
  id: string;
  field: string;
  kind: Kind;
  label: string;
  target: Target;
};
export function search(
  list: Corpus[],
  query: string,
  o: FindOptions,
  limit = 2000,
) {
  const re = compile(query, o);
  const matches: Match[] = [];
  let total = 0;
  if (!re) return { matches, total };
  for (const f of list) {
    const found = findIn(f.value, f.html, re);
    total += found.length;
    for (const m of found)
      if (matches.length < limit)
        matches.push({
          ...m,
          id: f.key + "#" + m.ordinal,
          field: f.key,
          kind: f.kind,
          label: f.label,
          target: f.target,
        });
  }
  return { matches, total };
}

/**
 * Replace in a project copy. With selected, only those match IDs change, and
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
  const re = compile(query, o);
  let count = 0,
    skipped = 0;
  if (!re) return { count, skipped };
  const changed = new Map<string, { before: string; after: string }>();
  const { selected, expected } = options;
  const wanted =
    selected &&
    new Set([...selected].map((id) => id.slice(0, id.lastIndexOf("#"))));
  const all = fields(p).filter((f) => !options.filter || options.filter(f));
  for (const f of all) {
    const value = f.get();
    if (!value) continue;
    if (wanted && !wanted.has(f.key)) continue;
    if (expected && expected.has(f.key) && expected.get(f.key) !== value) {
      skipped++;
      continue;
    }
    const r = replaceIn(
      value,
      f.html,
      re,
      replacement,
      o,
      selected ? (i) => selected.has(f.key + "#" + i) : undefined,
    );
    if (!r.count) continue;
    f.set(r.text);
    count += r.count;
    changed.set(f.key, { before: value, after: r.text });
  }
  // Keep translations current when their source and text changed together.
  const sources: [{ translatedFrom?: Record<string, string> }, string][] = [];
  for (const l of p.game?.lines || []) {
    sources.push([l, "line:" + l.id]);
    for (const c of l.choices) sources.push([c, "choice:" + c.id]);
  }
  for (const [x, k] of sources) {
    const source = changed.get(k + ":text");
    if (!source || !x.translatedFrom) continue;
    for (const lang of Object.keys(x.translatedFrom))
      if (
        x.translatedFrom[lang] === source.before &&
        changed.has(k + ":tr:" + lang)
      )
        x.translatedFrom[lang] = source.after;
  }
  return { count, skipped };
}

/** Rename a Codex entry and replace its old name as a whole word everywhere else. */
export const renameOptions: FindOptions = { matchCase: true, wholeWord: true };
export const renameFilter = (entry: string) => (f: Field) =>
  f.key !== "entry:" + entry + ":title";
export function rename(
  p: Project,
  entry: string,
  name: string,
  selected?: Set<string>,
  expected?: Map<string, string>,
) {
  const e = p.entries.find((x) => x.id === entry);
  if (!e || !name.trim()) return { count: 0, skipped: 0 };
  const old = e.title;
  e.title = name;
  e.edited = new Date().toISOString();
  if (!old.trim() || old === name) return { count: 0, skipped: 0 };
  return replaceAll(p, old, renameOptions, name, {
    selected,
    expected,
    filter: renameFilter(entry),
  });
}
