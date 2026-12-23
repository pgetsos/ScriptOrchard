import { diffArrays } from "diff";
import {
  decodeEntities,
  htmlNotes,
  htmlText,
  noteScan,
  scanHtml,
} from "../shared/text.ts";
import { blocksOf, voidTags, type Block } from "./blocks.ts";
import { plural, t } from "./i18n.ts";

// Compares two versions of a scene and lists the changes, each of which can be
// kept or undone on its own. Paragraph breaks and formatting count as much as
// words. The comparison holds every character of both versions: taking all
// changes gives the new version, and taking none gives the old one.

export type Version = { body: string; html: boolean };

/** A word, space or sign with its formatting, or the start of a block. */
type Token = {
  /** Tokens with the same key are the same to a reader. */
  key: string;
  raw: string;
  text: string;
  marks: string[];
  /** The block that starts here. */
  block?: Block;
  /** A block that is only compared as a whole, such as a divider. */
  whole?: boolean;
  /** A footnote, which is kept or undone in one piece. */
  note?: boolean;
};
type Part = { change: number; a: Token[]; b: Token[] };
type Node =
  | { kind: "same"; a: string; b: string; changes: number[] }
  | {
      kind: "text";
      a: string;
      b: string;
      changes: number[];
      parts: Part[];
      plain: boolean;
      known: Map<string, string>;
    }
  | { kind: "inside"; a: Block; b: Block; changes: number[]; nodes: Node[] };

export type Change = {
  label: string;
  before: string;
  after: string;
  /** The text is the same and only its look changed. */
  look: boolean;
  /** A little text on either side. */
  lead: string;
  tail: string;
};
export type Segment = {
  kind: "same" | "removed" | "added" | "look";
  text: string;
  change: number;
};
export type Comparison = {
  changes: Change[];
  segments: Segment[];
  nodes: Node[];
};

// Scripts without spaces between words are compared sign by sign.
const pieces =
  /\r?\n|[^\S\n]+|&(?:#\d{1,7}|#[xX][\da-fA-F]{1,6}|[a-zA-Z][a-zA-Z\d]{1,31});|[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]|(?:(?![\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}])[\p{L}\p{M}\p{N}_'’])+|[\s\S]/gu;
const textBlock = /^(p|h[1-6])$/;

function words(raw: string, marks: string[], plain = false): Token[] {
  const look = marks.join("");
  return Array.from(raw.matchAll(pieces), ([piece]) => {
    // A line break in HTML source is only a space.
    const text = plain ? piece : decodeEntities(piece).replace(/\r?\n/, " ");
    return { key: look + "\u0001" + text, raw: piece, text, marks };
  });
}
/** The content of a paragraph, or undefined when it isn't plain prose. */
function inline(html: string): Token[] | undefined {
  // The tags of a paragraph with thousands of them are still read once.
  const tokens: Token[] = [];
  let marks: { name: string; tag: string }[] = [],
    stack: string[] = [],
    covered = 0,
    broken = false,
    note = "";
  const open = noteScan();
  for (const part of tagsAndText(html)) {
    covered += part.source.length;
    if (part.name) open.see(part.name, part.closing, part.source);
    if (open.id || note) {
      note += part.source;
      if (open.id) continue;
      tokens.push({
        key: stack.join("") + "\u0006" + note,
        raw: note,
        text: noteLabel(note),
        marks: stack,
        note: true,
      });
      note = "";
      continue;
    }
    if (!part.name) {
      for (const token of words(part.source, stack)) tokens.push(token);
      continue;
    }
    if (part.closing) {
      if (marks.at(-1)?.name !== part.name) broken = true;
      marks = marks.slice(0, -1);
    } else if (voidTags.has(part.name)) {
      tokens.push({
        key: stack.join("") + "\u0002" + part.source,
        raw: part.source,
        text: part.name === "br" ? "\n" : "",
        marks: stack,
      });
      continue;
    } else marks = [...marks, { name: part.name, tag: part.source }];
    if (marks.length > 40) broken = true;
    if (broken) return;
    stack = marks.map((x) => x.tag);
  }
  return marks.length || note || covered !== html.length ? undefined : tokens;
}
/** How a list of changes shows a footnote inside its sentence. */
const noteLabel = (html: string) =>
  " [" +
  (t("Footnote:") + " " + (htmlNotes(html)[0]?.text ?? ""))
    .replace(/\s+/g, " ")
    .trim() +
  "]";
function tagsAndText(html: string) {
  const parts: { name: string; closing: boolean; source: string }[] = [];
  scanHtml(
    html,
    (source) => parts.push({ name: "", closing: false, source }),
    (name, closing, source) => parts.push({ name, closing, source }),
  );
  return parts;
}
const whole = (block: Block): Token => ({
  key: "\u0003" + block.raw.trim(),
  raw: block.raw,
  text: htmlText(block.raw).replace(/\s+/g, " ").trim(),
  marks: [],
  block,
  whole: true,
});
/** The blocks as one run of tokens, each block starting with its own. */
function stream(blocks: Block[], plain: boolean): Token[][] {
  if (plain) return blocks.map((x) => words(x.raw, [], true));
  return blocks.map((block) => {
    const content = textBlock.test(block.name)
      ? inline(block.inner)
      : undefined;
    if (!content) return [whole(block)];
    return [
      { key: "\u0004" + block.tag, raw: "", text: "\n", marks: [], block },
      ...content,
    ];
  });
}
const isWord = (token: Token) =>
  !token.block && !token.note && /[\p{L}\p{N}]/u.test(token.text);

/** Differences between two lists of tokens, as runs of same and changed. */
function differences(a: Token[], b: Token[], timeout: number): Part[] {
  const numbers = new Map<string, number>();
  const number = (token: Token) => {
    let n = numbers.get(token.key);
    if (n === undefined) numbers.set(token.key, (n = numbers.size));
    return n;
  };
  // Without time left, the whole passage is one change.
  const found =
    timeout > 0 && diffArrays(a.map(number), b.map(number), { timeout });
  if (!found) return [{ change: 0, a, b }];
  const parts: Part[] = [];
  let i = 0,
    j = 0;
  for (const { added, removed, count } of found) {
    const same = !added && !removed;
    const left = added ? [] : a.slice(i, i + count),
      right = removed ? [] : b.slice(j, j + count);
    i += left.length;
    j += right.length;
    const last = parts.at(-1);
    if (last && last.change >= 0 && !same) {
      last.a = last.a.concat(left);
      last.b = last.b.concat(right);
    } else parts.push({ change: same ? -1 : 0, a: left, b: right });
  }
  return parts;
}
/** Most of the longer paragraph is also in the other one. */
function alike(a: Token[], b: Token[]) {
  const keys = new Set(a.map((token) => token.key));
  return (
    b.filter((token) => keys.has(token.key)).length * 2 >=
    Math.max(a.length, b.length)
  );
}
/** Join changes that only a space, a sign or one small word keeps apart. */
function joinCrumbs(parts: Part[]) {
  const out: Part[] = [];
  const size = (p: Part) =>
    Math.max(p.a.filter(isWord).length, p.b.filter(isWord).length);
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i],
      last = out.at(-1),
      next = parts[i + 1];
    if (part.change < 0 && last && next && last.change >= 0) {
      const kept = part.a.filter(isWord);
      const crumb =
        !part.a.some((token) => token.block || token.text.includes("\n")) &&
        size(last) > 0 &&
        size(next) > 0 &&
        (!kept.length ||
          (kept.length === 1 &&
            kept[0].text.length < 4 &&
            size(last) > 1 &&
            size(next) > 1));
      if (crumb) {
        last.a = [...last.a, ...part.a, ...next.a];
        last.b = [...last.b, ...part.b, ...next.b];
        i++;
        continue;
      }
    }
    out.push(part);
  }
  return out;
}
/**
 * "b ¶ c" added after "a ¶" is the same as "¶ b" added after "a", and reads
 * better: move an addition or removal so it starts with a whole block.
 */
function startAtBlocks(parts: Part[]) {
  for (let i = 1; i < parts.length; i++) {
    const part = parts[i],
      before = parts[i - 1];
    if (part.change < 0 || (part.a.length && part.b.length)) continue;
    if (before.change >= 0 || (parts[i + 1]?.change ?? -1) >= 0) continue;
    const side = part.a.length ? "a" : "b";
    const run = part[side];
    if (!run.length || run[0].block) continue;
    // Moving left by n is possible while the ends match.
    let n = 0;
    while (
      n < run.length &&
      n < before.a.length &&
      before[side][before[side].length - 1 - n].key ===
        run[run.length - 1 - n].key
    ) {
      n++;
      if (run[run.length - n].block) break;
    }
    if (!n || !run[run.length - n].block) continue;
    const next = (parts[i + 1] ??= { change: -1, a: [], b: [] });
    const from = before.a.length - n;
    const moved = { a: before.a.slice(from), b: before.b.slice(from) };
    const other = side === "a" ? "b" : "a";
    before.a = before.a.slice(0, from);
    before.b = before.b.slice(0, from);
    part[side] = [...moved[side], ...run.slice(0, run.length - n)];
    next[side] = [...run.slice(run.length - n), ...next[side]];
    next[other] = [...moved[other], ...next[other]];
  }
  return parts.filter((p) => p.a.length || p.b.length);
}
/** Whole blocks that were only added or only removed are separate changes. */
function separateBlocks(parts: Part[]) {
  return parts.flatMap((part, i) => {
    const run = part.a.length ? part.a : part.b;
    const next = parts[i + 1];
    if (
      part.change < 0 ||
      (part.a.length && part.b.length) ||
      !run[0].block ||
      (next && !(next.a[0] ?? next.b[0]).block)
    )
      return [part];
    const starts = run.flatMap((token, at) => (token.block ? [at] : []));
    return starts.map((at, k) => {
      const tokens = run.slice(at, starts[k + 1]);
      return part.a.length
        ? { change: 0, a: tokens, b: [] }
        : { change: 0, a: [], b: tokens };
    });
  });
}

/** Lists, quotes and tables that are the same one with other content. */
function pairs(a: Block[], b: Block[]) {
  const holds = (x: Block) =>
    /^(ul|ol|li|blockquote|table|thead|tbody|tfoot|tr|td|th|div|section)$/.test(
      x.name,
    );
  const left = a.flatMap((x, i) => (holds(x) ? [i] : [])),
    right = b.flatMap((x, i) => (holds(x) ? [i] : []));
  if (!left.length || !right.length || left.length * right.length > 4000)
    return [];
  const bag = (x: Block) => new Set(htmlText(x.inner).split(/\s+/, 400));
  const bags = {
    a: left.map((i) => bag(a[i])),
    b: right.map((i) => bag(b[i])),
  };
  const alone = left.length === 1 && right.length === 1;
  const likeness = (i: number, j: number) => {
    if (a[left[i]].tag !== b[right[j]].tag) return 0;
    let shared = 0;
    for (const word of bags.a[i]) if (bags.b[j].has(word)) shared++;
    const score = (2 * shared) / (bags.a[i].size + bags.b[j].size);
    return score > 0.3 ? score : alone ? 0.01 : 0;
  };
  // The best pairs that keep their order.
  const width = right.length + 1;
  const best = new Float64Array((left.length + 1) * width);
  const like = new Float64Array(left.length * right.length);
  for (let i = left.length - 1; i >= 0; i--)
    for (let j = right.length - 1; j >= 0; j--) {
      const score = (like[i * right.length + j] = likeness(i, j));
      best[i * width + j] = Math.max(
        best[(i + 1) * width + j],
        best[i * width + j + 1],
        score ? score + best[(i + 1) * width + j + 1] : 0,
      );
    }
  const found: [number, number][] = [];
  for (let i = 0, j = 0; i < left.length && j < right.length;) {
    const score = like[i * right.length + j];
    if (score && best[i * width + j] === score + best[(i + 1) * width + j + 1])
      found.push([left[i++], right[j++]]);
    else if (best[(i + 1) * width + j] >= best[i * width + j + 1]) i++;
    else j++;
  }
  return found;
}

const rawOf = (blocks: Block[]) => blocks.map((x) => x.raw).join("");
// i18n
const styles: Record<string, string> = {
  strong: "bold",
  b: "bold",
  em: "italics",
  i: "italics",
  u: "underline",
  s: "strikethrough",
  del: "strikethrough",
  mark: "highlight",
  a: "link",
  code: "code",
  sub: "subscript",
  sup: "superscript",
};
// i18n
const blockNames: Record<string, string> = {
  p: "Paragraph",
  ul: "List",
  ol: "Numbered list",
  li: "List item",
  blockquote: "Quote",
  pre: "Code block",
  hr: "Divider",
  table: "Table",
  tr: "Table row",
  td: "Table cell",
  th: "Table cell",
  img: "Image",
  figure: "Picture",
};
// i18n
const alignments = {
  center: "centered",
  right: "right-aligned",
  left: "left-aligned",
  justify: "justified",
};
const lower = (text: string) => text[0].toLowerCase() + text.slice(1);
function blockName(token: Token) {
  const { name = "", tag = "" } = token.block ?? {};
  const base = /^h[1-6]$/.test(name)
    ? t("Heading {n}", { n: name[1] })
    : t(blockNames[name] ?? "Block");
  const align = /text-align:\s*(center|right|left|justify)/i.exec(tag)?.[1];
  return align
    ? base +
        ", " +
        t(alignments[align.toLowerCase() as keyof typeof alignments])
    : base;
}
/** Formatting on every word, by name. */
function looks(tokens: Token[]) {
  const names = new Set<string>();
  for (const token of tokens)
    for (const tag of token.marks) {
      const name = /^<([a-z0-9]+)/i.exec(tag)?.[1].toLowerCase() ?? "";
      names.add(
        styles[name]
          ? t(styles[name])
          : tag.includes("data-codex")
            ? t("Codex link")
            : t("style"),
      );
    }
  return names;
}
const plainText = (tokens: Token[]) =>
  tokens
    .map((token) => (token.block && !token.whole ? " " : token.text))
    .join("")
    .replace(/\s+/g, " ")
    .trim();
const capital = (text: string) => text[0].toUpperCase() + text.slice(1);
/** What happened, in a few words. */
function describe(part: Part, next: Token | undefined, plain: boolean) {
  const { a, b } = part;
  const breaks = (tokens: Token[]) =>
    tokens.filter(
      (token) => token.block || (plain && token.text.includes("\n")),
    );
  const from = breaks(a),
    to = breaks(b);
  const text = plainText(a),
    now = plainText(b);
  if (!from.length && !to.length) {
    // Spaces beside a footnote come and go with it.
    const only = (tokens: Token[]) =>
      tokens.every((token) => token.note || !token.text.trim());
    if (
      (a.some((token) => token.note) || b.some((token) => token.note)) &&
      only(a) &&
      only(b)
    )
      return !b.some((token) => token.note)
        ? t("Footnote removed")
        : a.some((token) => token.note)
          ? t("Footnote changed")
          : t("Footnote added");
    if (
      a.map((token) => token.text).join("") ===
      b.map((token) => token.text).join("")
    ) {
      const had = looks(a),
        has = looks(b);
      const added = [...has].filter((x) => !had.has(x)),
        gone = [...had].filter((x) => !has.has(x));
      const list = [
        added.length ? t("{names} added", { names: added.join(", ") }) : "",
        gone.length ? t("{names} removed", { names: gone.join(", ") }) : "",
      ].filter(Boolean);
      if (!list.length) return t("Formatting changed");
      return capital(
        list.length > 1 ? t("{a}; {b}", { a: list[0], b: list[1] }) : list[0],
      );
    }
    if (!text && !now) {
      const had = a.some((token) => token.text === "\n"),
        has = b.some((token) => token.text === "\n");
      return had === has
        ? t("Spacing changed")
        : has
          ? t("Line break added")
          : t("Line break removed");
    }
    return !text
      ? t("Text added")
      : !now
        ? t("Text removed")
        : t("Text changed");
  }
  if (text === now) {
    const empty = !text && (!next || !!next.block);
    if (from.length < to.length)
      return to[0].whole
        ? t("{block} added", { block: blockName(to[0]) })
        : empty && !from.length
          ? t("Empty paragraph added")
          : t("Paragraph split");
    if (from.length > to.length)
      return from[0].whole
        ? t("{block} removed", { block: blockName(from[0]) })
        : empty && !to.length
          ? t("Empty paragraph removed")
          : t("Paragraphs joined");
    const k = from.findIndex((token, i) => token.key !== to[i].key);
    if (k < 0) return t("Formatting changed");
    const old = blockName(from[k]),
      name = blockName(to[k]);
    if (old === name && name === t("Picture")) return t("Picture changed");
    return old === name
      ? t("{block} formatting changed", { block: old })
      : old + " → " + lower(name);
  }
  const block = (list: Token[]) => ({
    block: plain ? t("Paragraph") : blockName(list[0]),
  });
  if (!a.length && (!next || next.block || plain))
    return to.length > 1
      ? plural(to.length, {
          one: "{n} paragraph added",
          other: "{n} paragraphs added",
        })
      : t("{block} added", block(to));
  if (!b.length && (!next || next.block || plain))
    return from.length > 1
      ? plural(from.length, {
          one: "{n} paragraph removed",
          other: "{n} paragraphs removed",
        })
      : t("{block} removed", block(from));
  return !a.length
    ? t("Text added")
    : !b.length
      ? t("Text removed")
      : t("Text changed");
}
/** Text for the list of changes, with a sign for each paragraph break. */
const shown = (tokens: Token[], start: boolean) =>
  tokens
    .map((token, i) =>
      token.whole
        ? token.text || "[" + lower(blockName(token)) + "]"
        : token.block
          ? start && !i
            ? ""
            : " ¶ "
          : token.text.replace(
              /\r?\n/,
              token.raw.startsWith("<") ? " ↵ " : " ¶ ",
            ),
    )
    .join("");
/** Up to about forty letters next to a change, within the paragraph. */
function near(tokens: Token[], end: boolean) {
  let text = "";
  for (
    let i = end ? tokens.length - 1 : 0;
    tokens[i] && !tokens[i].block && text.length < 40;
    i += end ? -1 : 1
  ) {
    if (tokens[i].text.includes("\n")) break;
    text = end ? tokens[i].text + text : text + tokens[i].text;
  }
  return text;
}

export function compareVersions(
  before: string,
  after: string,
  { html = true, limit = 700 }: { html?: boolean; limit?: number } = {},
): Comparison {
  const changes: Change[] = [],
    segments: Segment[] = [];
  const until = Date.now() + limit;
  const left = () => until - Date.now();
  const show = (kind: Segment["kind"], text: string, change = -1) => {
    const last = segments.at(-1);
    if (text.startsWith("\n") && (last?.text ?? "\n").endsWith("\n"))
      text = text.slice(1);
    if (!text) return;
    if (last && last.kind === kind && last.change === change) last.text += text;
    else segments.push({ kind, text, change });
  };
  const paragraph = (raw: string) =>
    html ? htmlText(raw).replace(/\n+/g, "\n").replace(/^\n/, "") : raw;

  function text(a: Block[], b: Block[]): Node {
    const tokens = { a: stream(a, !html), b: stream(b, !html) };
    let parts: Part[] = [];
    // Small edits all over a scene are compared paragraph by paragraph, which
    // takes far less time than looking for text that moved between them.
    if (
      a.length === b.length &&
      a.length > 5 &&
      tokens.a.every((x, i) => alike(x, tokens.b[i]))
    )
      for (let i = 0; i < a.length; i++)
        parts.push(...differences(tokens.a[i], tokens.b[i], left()));
    else parts = differences(tokens.a.flat(), tokens.b.flat(), left());
    parts = separateBlocks(startAtBlocks(joinCrumbs(parts)));
    const known = new Map<string, string>();
    if (html)
      for (const [blocks, lists] of [
        [b, tokens.b],
        [a, tokens.a],
      ] as const)
        blocks.forEach((block, i) =>
          known.set(
            lists[i].map((token) => token.key).join("\u0005"),
            block.raw,
          ),
        );
    const own: number[] = [];
    parts.forEach((part, i) => {
      if (part.change < 0) {
        show("same", spoken(part.b));
        return;
      }
      const last = parts[i - 1],
        next = parts[i + 1];
      const follows = next && (next.b[0] ?? next.a[0]);
      part.change = changes.length;
      own.push(part.change);
      const breaks = (tokens: Token[]) =>
        tokens.filter((token) => token.block).length;
      // The sign at the start says nothing when whole paragraphs change.
      const start =
        !last ||
        (breaks(part.a) > 0 && breaks(part.b) > 0) ||
        (!(part.a.length && part.b.length) && (!follows || !!follows.block));
      const text = plainText(part.b);
      const old = shown(part.a, start),
        now = shown(part.b, start);
      const look =
        !!text &&
        text === plainText(part.a) &&
        breaks(part.a) === breaks(part.b);
      changes.push({
        label: describe(part, follows, !html),
        before: old,
        after: now,
        look,
        lead: last && last.change < 0 ? near(last.b, true) : "",
        tail: next && next.change < 0 ? near(next.b, false) : "",
      });
      // A heading that became smaller, or a paragraph that moved to the right.
      const restyled =
        part.a.length === part.b.length &&
        [...part.a, ...part.b].every((token) => token.block && !token.whole);
      if (restyled) {
        show("same", "\n");
        show("look", "¶ ", part.change);
      } else if (look) show("look", spoken(part.b), part.change);
      else {
        show("removed", spoken(part.a, true), part.change);
        show("added", spoken(part.b, true), part.change);
      }
    });
    if (html) show("same", "\n");
    return {
      kind: "text",
      a: rawOf(a),
      b: rawOf(b),
      changes: own,
      parts,
      plain: !html,
      known,
    };
  }
  /** Text for reading the whole scene, one paragraph a line. */
  const spoken = (tokens: Token[], marked = false) =>
    tokens
      .map((token) =>
        token.whole
          ? "\n" + (token.text || "[" + lower(blockName(token)) + "]")
          : marked && (token.block || (!html && token.text.includes("\n")))
            ? "¶\n"
            : token.text,
      )
      .join("");

  function compare(a: Block[], b: Block[]): Node[] {
    const nodes: Node[] = [];
    const numbers = new Map<string, number>();
    const number = (x: Block) => {
      let n = numbers.get(x.raw);
      if (n === undefined) numbers.set(x.raw, (n = numbers.size));
      return n;
    };
    const found = diffArrays(a.map(number), b.map(number), {
      timeout: Math.max(100, left()),
    }) ?? [
      { removed: true, added: false, count: a.length },
      { removed: false, added: true, count: b.length },
    ];
    let i = 0,
      j = 0;
    let old: Block[] = [],
      now: Block[] = [];
    const flush = () => {
      if (old.length || now.length) changed(nodes, old, now);
      old = [];
      now = [];
    };
    for (const { added, removed, count } of found) {
      if (added) now.push(...b.slice(j, (j += count)));
      else if (removed) old.push(...a.slice(i, (i += count)));
      else {
        flush();
        const raw = rawOf(b.slice(j, j + count));
        nodes.push({ kind: "same", a: raw, b: raw, changes: [] });
        show("same", paragraph(raw));
        i += count;
        j += count;
      }
    }
    flush();
    return nodes;
  }
  function changed(nodes: Node[], a: Block[], b: Block[]) {
    let i = 0,
      j = 0;
    for (const [m, n] of html ? pairs(a, b) : []) {
      if (m > i || n > j) nodes.push(text(a.slice(i, m), b.slice(j, n)));
      const inner = compare(blocksOf(a[m].inner), blocksOf(b[n].inner));
      nodes.push({
        kind: "inside",
        a: a[m],
        b: b[n],
        nodes: inner,
        changes: inner.flatMap((x) => x.changes),
      });
      i = m + 1;
      j = n + 1;
    }
    if (i < a.length || j < b.length) nodes.push(text(a.slice(i), b.slice(j)));
  }
  const nodes = compare(
    html ? blocksOf(before) : lines(before),
    html ? blocksOf(after) : lines(after),
  );
  return { changes, segments, nodes };
}
/** Plain text as one block a line. */
const lines = (text: string): Block[] =>
  (text.match(/[^\n]*\n|[^\n]+$/g) ?? []).map((raw) => ({
    name: "",
    tag: "",
    open: "",
    inner: raw,
    close: "",
    raw,
  }));

/** HTML of tokens with their formatting. */
function inlineHtml(tokens: Token[]) {
  let html = "",
    open: string[] = [];
  const name = (tag: string) => /^<([a-z0-9]+)/i.exec(tag)?.[1] ?? "span";
  const move = (marks: string[]) => {
    let shared = 0;
    while (shared < open.length && open[shared] === marks[shared]) shared++;
    for (const tag of open.slice(shared).reverse())
      html += "</" + name(tag) + ">";
    html += marks.slice(shared).join("");
    open = marks;
  };
  for (const token of tokens) {
    move(token.marks);
    html += token.raw;
  }
  move([]);
  return html;
}
function write(tokens: Token[], known: Map<string, string>) {
  let html = "",
    from = 0;
  const flush = (to: number) => {
    const [first, ...rest] = tokens.slice(from, to);
    if (!first) return;
    if (!first.block || first.whole)
      html += first.block ? first.raw : inlineHtml([first, ...rest]);
    else
      html +=
        // A paragraph that is the same as in one version stays as it was.
        known.get([first, ...rest].map((token) => token.key).join("\u0005")) ??
        first.block.open + inlineHtml(rest) + first.block.close;
    from = to;
  };
  tokens.forEach((token, i) => token.block && i && flush(i));
  flush(tokens.length);
  return html;
}
/**
 * The scene with some changes taken. Everything else, including differences
 * nobody can see, comes from the new version when `rest` is true.
 */
export function assemble(
  nodes: Node[],
  take: (change: number) => boolean,
  rest: boolean,
): string {
  return nodes
    .map((node) => {
      const taken = node.changes.filter(take).length;
      const side = !node.changes.length
        ? rest
        : taken === node.changes.length
          ? true
          : taken
            ? undefined
            : false;
      if (side !== undefined) {
        const raw = side ? node.b : node.a;
        return typeof raw === "string" ? raw : raw.raw;
      }
      if (node.kind === "same") return node.b;
      if (node.kind === "inside") {
        const shell = rest ? node.b : node.a;
        return shell.open + assemble(node.nodes, take, rest) + shell.close;
      }
      const tokens = node.parts.flatMap((p) =>
        (p.change < 0 ? rest : take(p.change)) ? p.b : p.a,
      );
      return node.plain
        ? tokens.map((token) => token.raw).join("")
        : write(tokens, node.known);
    })
    .join("");
}
