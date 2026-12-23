// Merges two versions of a text. The result holds only paragraphs and
// sentences that one of the writers wrote: words from both sides never end up
// in one sentence. Where both changed the same sentence, or the formatting of
// the same paragraph, the text keeps their version and mine is returned next
// to it, for the writer to decide.

import {
  common,
  content,
  gaps,
  regions,
  type Hunk,
  type Pair,
} from "./align.ts";
import { blockTags, htmlText, scanHtml } from "./text.ts";

export type Passage = {
  /** The paragraph before it in the merged text. */
  after: string;
  base: string;
  mine: string;
  theirs: string;
};

const voids = new Set(["br", "hr", "img", "wbr", "col", "input"]);

/**
 * The top-level blocks of editor HTML. Joined they give the same text. Null
 * when tags don't pair up, so the text can't be cut safely.
 */
export function htmlBlocks(html: string): string[] | null {
  const blocks: string[] = [],
    open: string[] = [];
  let start = 0,
    paired = true;
  const cut = (to: number) => {
    if (to > start) blocks.push(html.slice(start, to));
    start = to;
  };
  scanHtml(
    html,
    () => {},
    (name, closing, source, at) => {
      if (voids.has(name)) {
        if (closing) paired = false;
        else if (!open.length && name === "hr") {
          cut(at);
          cut(at + source.length);
        }
        return;
      }
      if (!closing) {
        // Loose text and inline tags form a block until the next real one.
        if (!open.length && blockTags.has(name)) cut(at);
        open.push(name);
      } else if (open.pop() !== name) paired = false;
      else if (!open.length && blockTags.has(name)) cut(at + source.length);
    },
  );
  cut(html.length);
  return paired && !open.length ? blocks : null;
}
export const balanced = (html: string) => !!htmlBlocks(html);
/** The lines of plain text, each with its line break. */
export const textLines = (text: string) =>
  text.match(/[^\n]*\n|[^\n]+$/g) ?? [];
export const blocksOf = (text: string, html: boolean) =>
  html ? htmlBlocks(text) : textLines(text);
export const plainOf = (text: string, html: boolean) =>
  html ? htmlText(text) : text;

// Sentences

type Unit = {
  /** The source without the space in front of it. */
  key: string;
  space: string;
  /** Tags inside a sentence, or a tag that stands for itself. */
  tags: string;
  /** A tag that starts or ends a block, or a line break. */
  edge: boolean;
  /** Nothing but such an edge comes before it. */
  first: boolean;
};
const lower = (c: string) => c !== c.toUpperCase() && c === c.toLowerCase();
/** Where the sentences of a text end. Unsure means no end. */
export function sentenceEnds(text: string): number[] {
  const ends: number[] = [];
  for (const m of text.matchAll(/([.!?…。！？;]+)["'”’»)\]›」』]*/g)) {
    const end = m.index + m[0].length;
    if (end >= text.length) break;
    if (/[。！？]$/.test(m[1])) {
      ends.push(end);
      continue;
    }
    // Semicolons end a sentence only in Greek, where they ask a question.
    if (m[1] === ";" && !/\p{Script=Greek}/u.test(text[m.index - 1] ?? ""))
      continue;
    if (!/\s/.test(text[end])) continue;
    let next = end;
    while (next < text.length && /\s/.test(text[next])) next++;
    const from = next;
    while (next < from + 4 && /["'“‘«„([–—-]/.test(text[next] ?? "")) next++;
    if (next >= text.length || lower(text[next])) continue;
    // "Mr. Hale", "J. Hale": an abbreviation or a very short sentence.
    if (
      m[0] === "." &&
      /(?:^|[^\p{L}])\p{Lu}\p{L}{0,2}$/u.test(
        text.slice(Math.max(0, m.index - 4), m.index),
      )
    )
      continue;
    ends.push(end);
  }
  return ends;
}
/** Cuts a passage into sentences and the tags between them, without loss. */
function units(source: string, html: boolean): Unit[] {
  const result: Unit[] = [];
  let first = true;
  const add = (raw: string, edge: boolean, tags: string) => {
    if (!raw) return;
    const key = raw.trimStart();
    result.push({
      key,
      space: edge ? "" : raw.slice(0, raw.length - key.length),
      tags,
      edge,
      first,
    });
    if (edge) result.at(-1)!.key = raw;
    first = edge;
  };
  type Piece = { at: number; raw: string; kind: "text" | "open" | "close" };
  let pieces: Piece[] = [];
  /** Adds the sentences collected since the last edge. */
  const flush = () => {
    let plain = "";
    for (const p of pieces) if (p.kind === "text") plain += p.raw;
    const ends = sentenceEnds(plain);
    let raw = "",
      tags = "",
      seen = 0,
      e = 0,
      due = false;
    const close = () => {
      add(raw, false, tags);
      raw = tags = "";
      due = false;
    };
    for (const p of pieces) {
      if (p.kind !== "text") {
        // Closing tags belong to the sentence before, opening ones to the next.
        if (due && p.kind === "open") close();
        raw += p.raw;
        tags += p.raw;
        continue;
      }
      let from = 0;
      if (due && p.raw) close();
      while (e < ends.length && ends[e] <= seen + p.raw.length) {
        const to = ends[e++] - seen;
        raw += p.raw.slice(from, to);
        from = to;
        due = true;
        if (from < p.raw.length) close();
      }
      raw += p.raw.slice(from);
      seen += p.raw.length;
    }
    close();
    pieces = [];
  };
  if (!html) {
    for (const line of textLines(source)) {
      const text = line.endsWith("\n") ? line.slice(0, -1) : line;
      if (text) pieces.push({ at: 0, raw: text, kind: "text" });
      flush();
      if (text !== line) add("\n", true, "");
    }
    return result;
  }
  let done = 0;
  // Comments and scripts are skipped by the scanner. Keep them as they are.
  const skipped = (at: number) => {
    if (at > done)
      pieces.push({ at: done, raw: source.slice(done, at), kind: "open" });
  };
  scanHtml(
    source,
    (raw, at) => {
      skipped(at);
      pieces.push({ at, raw, kind: "text" });
      done = at + raw.length;
    },
    (name, closing, raw, at) => {
      skipped(at);
      done = at + raw.length;
      if (blockTags.has(name) && name !== "br") {
        flush();
        add(raw, true, raw);
      } else
        pieces.push({
          at,
          raw,
          kind: closing || name === "br" ? "close" : "open",
        });
    },
  );
  skipped(source.length);
  flush();
  return result;
}

const same = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((x, i) => x === b[i]);

/**
 * Merges one passage by sentence. Null when both sides changed the same
 * sentence, added something at the same place, or both changed the formatting.
 */
function mergeSentences(
  base: string,
  mine: string,
  theirs: string,
  html: boolean,
): string | null {
  const [b, m, t] = [base, mine, theirs].map((x) => units(x, html));
  const keys = (list: Unit[]) => list.map((u) => u.key);
  const kb = keys(b);
  const pm = common(kb, keys(m)),
    pt = common(kb, keys(t));
  const inMine = new Map(pm),
    inTheirs = new Map(pt);
  let mineTags = false,
    theirTags = false;
  const tags = (list: Unit[]) => list.map((u) => u.tags).join("");
  const out: Unit[] = [];
  const keep = (from: number, to: number) => {
    for (let i = from; i < to; i++) {
      // Only the space in front may differ here, after a sentence before it
      // was added or removed.
      const x = m[inMine.get(i)!],
        y = t[inTheirs.get(i)!];
      out.push(x.space === b[i].space && x.first === b[i].first ? y : x);
    }
  };
  let at = 0;
  const all = regions(
    gaps(pm, b.length, m.length),
    gaps(pt, b.length, t.length),
  );
  for (const [n, r] of all.entries()) {
    keep(at, r.from);
    at = r.to;
    const old = b.slice(r.from, r.to),
      x = content(r, b, m, r.mine),
      y = content(r, b, t, r.theirs);
    const both = r.mine.length && r.theirs.length;
    if (both && !same(keys(x), keys(y))) return null;
    const next = r.mine.length ? x : y;
    if (!both && tags(old) !== tags(next)) {
      if (r.mine.length) mineTags = true;
      else theirTags = true;
    }
    // Something added right next to paragraphs the other side took away
    // could end up in the wrong one.
    const before = all[n - 1];
    if (before && before.to === r.from && !both) {
      const [a, c] = [before, r].map((z) => ({
        mine: !!z.mine.length,
        both: !!z.mine.length && !!z.theirs.length,
        added: z.from === z.to,
        removes: z.to > z.from && b.slice(z.from, z.to).some((u) => u.edge),
        text: b.slice(z.from, z.to).some((u) => !u.edge),
      }));
      if (
        a.mine !== c.mine &&
        !a.both &&
        ((a.added && c.removes && c.text) || (c.added && a.removes && a.text))
      )
        return null;
    }
    out.push(...next);
  }
  keep(at, b.length);
  if (html && mineTags && theirTags) return null;
  let text = "",
    last = "",
    first = true;
  for (const u of out) {
    // A sentence that moved away from or to the start of a paragraph.
    const gap =
      first || /[。！？]["'”’»)\]›」』]*$/.test(last.slice(-8)) ? "" : " ";
    text += (u.edge || first === u.first ? u.space : gap) + u.key;
    first = u.edge;
    last = u.key;
  }
  return !html || balanced(text) ? text : null;
}

// Paragraphs

/** The words of a paragraph, and all of them in a row. */
type Words = Set<string> & { row: string };
function wordsOf(block: string, html: boolean): Words {
  const list =
    plainOf(block, html)
      .slice(0, 20000)
      .toLowerCase()
      .match(/[\p{L}\p{M}\p{N}]+/gu) ?? [];
  return Object.assign(new Set(list), { row: ` ${list.join(" ")} ` });
}
function shared(a: Set<string>, b: Set<string>) {
  if (a.size > b.size) [a, b] = [b, a];
  let n = 0;
  for (const w of a) if (b.has(w)) n++;
  return n;
}
/** Whether one paragraph begins or ends with all of the other. */
function continued(a: Words, b: Words) {
  const [short, long] = [a.row, b.row].sort((x, y) => x.length - y.length);
  return long.startsWith(short) || long.endsWith(short);
}
/** How much one paragraph looks like an edited version of the other, or 0. */
function likeness(a: Words, b: Words) {
  if (!a.size || !b.size) return 0;
  const score = (2 * shared(a, b)) / (a.size + b.size);
  // Somebody wrote on. It counts more than some words in common.
  if (score < 0.8 && continued(a, b)) return 0.8;
  return score >= 0.4 ? score : 0;
}
/** Pairs paragraphs that are equal, and edited ones with their original. */
function pair(base: readonly string[], side: readonly string[], html: boolean) {
  const exact = common(base, side);
  const pairs: Pair[] = [...exact];
  let work = 2_000_000;
  const words = (list: readonly string[], from: number, to: number) =>
    list.slice(from, to).map((x) => {
      const set = wordsOf(x, html);
      work -= x.length;
      return set;
    });
  for (const g of gaps(exact, base.length, side.length)) {
    if (g.from === g.to || g.start === g.end) continue;
    if ((g.to === g.from + 1 && g.end === g.start + 1) || work <= 0) continue;
    nearest(
      words(base, g.from, g.to),
      words(side, g.start, g.end),
      g.from,
      g.start,
    );
  }
  /** Pairs edited paragraphs so that, together, they are as alike as can be. */
  function nearest(a: Words[], b: Words[], from: number, start: number) {
    const n = a.length,
      m = b.length;
    if (n * m > 2500) {
      // Too many to compare all. Look a little ahead of the last one found.
      let next = 0;
      const reach = 12 + Math.abs(n - m);
      a.forEach((x, i) => {
        let best = 0,
          found = -1;
        for (let j = next; j < Math.min(m, next + reach) && best < 0.7; j++) {
          if ((work -= x.size) < 0) return;
          const score = likeness(x, b[j]);
          if (score > best) {
            best = score;
            found = j;
          }
        }
        if (found < 0) return;
        pairs.push([from + i, start + found]);
        next = found + 1;
      });
      return;
    }
    const width = m + 1,
      table = new Float64Array((n + 1) * width),
      scores = new Float64Array(n * m);
    for (let i = n - 1; i >= 0; i--)
      for (let j = m - 1; j >= 0; j--) {
        const score = (scores[i * m + j] = likeness(a[i], b[j]));
        table[i * width + j] = Math.max(
          table[(i + 1) * width + j],
          table[i * width + j + 1],
          score ? table[(i + 1) * width + j + 1] + score : 0,
        );
      }
    for (let i = 0, j = 0; i < n && j < m;) {
      const score = scores[i * m + j],
        here = table[i * width + j];
      if (score && here === table[(i + 1) * width + j + 1] + score)
        pairs.push([from + i++, start + j++]);
      else if (here === table[(i + 1) * width + j]) i++;
      else j++;
    }
  }
  pairs.sort((x, y) => x[0] - y[0]);
  // As many new ones as old ones: each was rewritten where it stands.
  for (const g of gaps(pairs, base.length, side.length))
    if (g.to - g.from === g.end - g.start)
      for (let i = g.from; i < g.to; i++) pairs.push([i, g.start + i - g.from]);
  pairs.sort((x, y) => x[0] - y[0]);
  const edited = new Set<Hunk>();
  for (const [i, j] of pairs)
    if (base[i] !== side[j])
      edited.add({ from: i, to: i + 1, start: j, end: j + 1 });
  const hunks = [...gaps(pairs, base.length, side.length), ...edited].sort(
    (x, y) => x.from - y.from || x.to - y.to,
  );
  // A paragraph that was split, or joined with the next one, is one change.
  const inside = (part: readonly string[], whole: readonly string[]) => {
    const a = wordsOf(part.join(" "), html);
    return (
      a.size > 0 && shared(a, wordsOf(whole.join(" "), html)) >= 0.8 * a.size
    );
  };
  const result: Hunk[] = [];
  let last: Hunk | undefined;
  for (const h of hunks) {
    const e = last && edited.has(last) ? last : h,
      g = e === h ? last : h;
    if (
      last &&
      g &&
      edited.has(e) &&
      !edited.has(g) &&
      last.to === h.from &&
      last.end === h.start &&
      (g.start < g.end
        ? inside(side.slice(g.start, g.end), base.slice(e.from, e.to))
        : inside(base.slice(g.from, g.to), side.slice(e.start, e.end)))
    ) {
      result.pop();
      last = { from: last.from, to: h.to, start: last.start, end: h.end };
      edited.add(last);
    } else last = h;
    result.push(last);
  }
  return result;
}
/** Whether new paragraphs of both sides are versions of the same text. */
function repeats(a: readonly string[], b: readonly string[], html: boolean) {
  const x = wordsOf(a.join(" "), html),
    y = wordsOf(b.join(" "), html);
  return shared(x, y) * 2 >= Math.min(x.size, y.size) && x.size > 0;
}

/** Merges a text by paragraph, then by sentence. */
export function mergeText(
  base: string,
  mine: string,
  theirs: string,
  html = false,
): { text: string; passages: Passage[] } {
  if (mine === theirs || mine === base) return { text: theirs, passages: [] };
  if (theirs === base) return { text: mine, passages: [] };
  const cut = [base, mine, theirs].map((x) => blocksOf(x, html));
  if (cut.some((x) => !x))
    return { text: theirs, passages: [{ after: "", base, mine, theirs }] };
  const [b, m, t] = cut as string[][];
  const out: string[] = [],
    passages: Passage[] = [];
  const conflict = (x: string[], y: string[], z: string[]) => {
    passages.push({
      after: out.at(-1) ?? "",
      base: x.join(""),
      mine: y.join(""),
      theirs: z.join(""),
    });
    out.push(...z);
  };
  const hm = pair(b, m, html),
    ht = pair(b, t, html);
  let at = 0;
  for (const r of regions(hm, ht)) {
    out.push(...b.slice(at, r.from));
    at = r.to;
    const old = b.slice(r.from, r.to),
      x = content(r, b, m, r.mine),
      y = content(r, b, t, r.theirs);
    if (!r.theirs.length || same(x, y)) out.push(...x);
    else if (!r.mine.length) out.push(...y);
    else if (!old.length) {
      // Both added paragraphs here. What they have in common goes in once.
      let head = 0,
        tail = 0;
      const most = Math.min(x.length, y.length);
      while (head < most && x[head] === y[head]) head++;
      while (tail < most - head && x.at(-1 - tail) === y.at(-1 - tail)) tail++;
      const xs = x.slice(head, x.length - tail),
        ys = y.slice(head, y.length - tail);
      out.push(...x.slice(0, head));
      if (xs.length && ys.length && repeats(xs, ys, html)) conflict([], xs, ys);
      else out.push(...ys, ...xs);
      out.push(...x.slice(x.length - tail));
    } else if (old.length === x.length && old.length === y.length)
      old.forEach((p, i) => {
        if (x[i] === p || x[i] === y[i]) out.push(y[i]);
        else if (y[i] === p) out.push(x[i]);
        else {
          const merged = mergeSentences(p, x[i], y[i], html);
          if (merged === null) conflict([p], [x[i]], [y[i]]);
          else out.push(merged);
        }
      });
    else {
      const merged = mergeSentences(old.join(""), x.join(""), y.join(""), html);
      if (merged === null) conflict(old, x, y);
      else out.push(merged);
    }
  }
  out.push(...b.slice(at));
  // Lines need their break when something follows them.
  if (!html)
    for (let i = 0; i < out.length - 1; i++)
      if (out[i] && !out[i].endsWith("\n")) out[i] += "\n";
  return { text: out.join(""), passages };
}
