import {
  addText,
  append,
  inlineLines,
  inlineText,
  isNote,
  isRun,
  nested,
  toHtml,
  type Block,
  type Inline,
  type Run,
  type Style,
} from "./doc.ts";

// How a line of a screenplay is read. The editor, the page estimate, Fountain
// files and the screenplay PDF all ask here, so they agree on who speaks.

export type Cue =
  "character" | "dialogue" | "aside" | "heading" | "action" | "transition";
export type Kind =
  | Cue
  | "lyric"
  | "centered"
  | "page"
  | "section"
  | "synopsis"
  /** A note on a line of its own. */
  | "note";
export type Element = {
  kind: Kind;
  inline: Inline[];
  /** Depth of a section. */
  level?: number;
  /** A character who speaks at the same time as the one before. */
  dual?: true;
  /** Lyrics outside of any speech. */
  alone?: true;
};

const place = /^(?:INT\.?\/EXT|EXT\.?\/INT|INT|EXT|I\/E|EST)(?:\.\s*|\s+)/i;
const loud = /^(?:INT|EXT|I\/E|EST)\b/;
/** Whether a line opens a scene, such as "INT. LIGHTHOUSE - NIGHT". */
export const isHeading = (text: string) => place.test(text.trim());
/** All in capitals. There is seldom a capital "ß" where one belongs. */
export const capitals = (text: string) =>
  /\p{Lu}/u.test(text) &&
  text.toUpperCase() ===
    (text.includes("ß") ? text.replaceAll("ß", "SS") : text);
/** A character line without "(V.O.)", "(CONT'D)" and the dual mark. */
export function speakerName(text: string) {
  let name = text.trim();
  if (name.endsWith("^")) name = name.slice(0, -1).trimEnd();
  while (name.endsWith(")")) {
    const at = name.lastIndexOf("(");
    if (at < 1) break;
    name = name.slice(0, at).trimEnd();
  }
  return name;
}
/** A heading without its scene number, as in "INT. HOUSE - DAY #12A#". */
export function sceneNumber(heading: string): {
  text: string;
  number?: string;
} {
  const text = heading.trim();
  const at = text.endsWith("#") ? text.lastIndexOf("#", text.length - 2) : -1;
  const number = at < 1 ? "" : text.slice(at + 1, -1);
  return /^[\p{L}\p{N}.-]{1,20}$/u.test(number)
    ? { text: text.slice(0, at).trimEnd(), number }
    : { text };
}
/** Where a scene plays: "LIGHTHOUSE - NIGHT" for "INT./EXT. LIGHTHOUSE - NIGHT". */
export const placeName = (heading: string) => {
  const { text } = sceneNumber(heading);
  return text.replace(place, "").trim() || text;
};
const cut =
  /^(?:(?:smash |match |jump |hard |time )?(?:cut|dissolve|fade|wipe)) to:$/i;
const fades = /^FADE (?:IN:|OUT[.:]|TO (?:BLACK|WHITE)[.:])$/i;

/** Removes emphasis marks around a whole line, without touching the inside. */
function bare(text: string) {
  let from = 0,
    to = text.length;
  while (text[from] === "*" || text[from] === "_") from++;
  while (to > from && (text[to - 1] === "*" || text[to - 1] === "_")) to--;
  return text.slice(from, to);
}

type Place = {
  previous: Kind;
  /** No line of the same paragraph stands above. */
  above: boolean;
  /** Whether a blank line follows. The editor doesn't say. */
  below?: boolean;
};
type Reading = {
  kind: Kind;
  /** The part of the line that is not a mark. */
  from: number;
  to: number;
  level?: number;
  dual?: true;
  alone?: true;
};
/** Reads one line that is not blank. Every rule about lines lives here. */
function read(text: string, { previous, above, below }: Place): Reading {
  const value = text.trim();
  const start = text.length - text.trimStart().length,
    end = start + value.length;
  const as = (kind: Kind, skip = 0, drop = 0, more = {}): Reading => {
    let from = start + skip,
      to = end - drop;
    while (from < to && !text[from].trim()) from++;
    while (to > from && !text[to - 1].trim()) to--;
    return { kind, from, to, ...more };
  };
  const words = bare(value),
    direction = words[0] === "(" && words.endsWith(")");
  if (value.length > 2 && /^=+$/.test(value)) return as("page", value.length);
  const speech =
    previous === "character" ||
    previous === "aside" ||
    (!above && (previous === "dialogue" || previous === "lyric"));
  if (value[0] === "~") return as("lyric", 1, 0, speech ? {} : { alone: true });
  if (speech) return as(direction ? "aside" : "dialogue");
  if (value[0] === "!") return as("action", 1);
  if (value[0] === ">")
    return value.length > 1 && value.endsWith("<")
      ? as("centered", 1, 1)
      : as("transition", 1);
  if (!above) return as("action");
  if (value[0] === "." && value[1] !== ".") return as("heading", 1);
  if (value[0] === "@" && value.length > 1)
    return value.endsWith("^")
      ? as("character", 1, 1, { dual: true })
      : as("character", 1);
  if (value[0] === "#") {
    const level = /^#{1,6}/.exec(value)![0].length;
    return as("section", level, 0, { level });
  }
  if (value[0] === "=") return as("synopsis", 1);
  if (place.test(words)) {
    // "Int. house" can be typed in a hurry, "Int. she said." is a sentence.
    if (
      loud.test(words) ||
      (/^[a-z/]+\./i.test(words) &&
        (below === undefined ? !/[.!?]$/.test(words) : below))
    )
      return as("heading");
  }
  if (
    below !== false &&
    // In a file, a space after the colon says that this is no transition.
    !(below && /:[ \t]$/.test(text)) &&
    (cut.test(words) ||
      fades.test(words) ||
      (words.endsWith(" TO:") && capitals(words)))
  )
    return as("transition");
  if (
    below === undefined &&
    (previous === "dialogue" || previous === "lyric") &&
    direction
  )
    return as("aside");
  if (below !== true && words.length < 100) {
    const name = speakerName(words);
    if (
      name.length < 46 &&
      capitals(name) &&
      // Without a line below to go by, "BANG!" is more likely a sound.
      (below === false || !/[.!?:]$/.test(name))
    )
      return value.endsWith("^")
        ? as("character", 0, 1, { dual: true })
        : as("character");
  }
  return as("action");
}
/** What the next line follows. Lyrics that nobody sings are like action. */
const after = ({ kind, alone }: Pick<Element, "kind" | "alone">): Kind =>
  alone ? "action" : kind;
/**
 * What a paragraph is in the scene editor, given the one before it. Without
 * one, "(quietly)" is taken for a direction to a speaker.
 */
export function cue(text: string, before?: Cue): Cue {
  if (!text.trim()) return "action";
  const { kind, alone } = read(text, {
    previous: before ?? (text.trim()[0] === "(" ? "dialogue" : "action"),
    above: true,
  });
  if (kind === "lyric") return alone ? "action" : "dialogue";
  return kind === "centered" ||
    kind === "page" ||
    kind === "section" ||
    kind === "synopsis" ||
    kind === "note"
    ? "action"
    : kind;
}

/** A line on its own, and its words without a mark such as "!". */
export function lineOf(text: string): { kind: Kind; words: string } {
  if (!text.trim()) return { kind: "action", words: "" };
  const { kind, from, to } = read(text, { previous: "action", above: true });
  return { kind, words: text.slice(from, to) };
}

// Emphasis inside a line

/** Fountain emphasis as runs: *italic*, **bold**, _underline_ and escapes. */
export function emphasis(line: string): Inline[] {
  type Token = { text: string; on?: keyof Style; off?: keyof Style };
  const tokens: Token[] = [];
  const open: { bold?: Token; italic?: Token; underline?: Token } = {};
  let words = "";
  const flush = () => {
    if (words) tokens.push({ text: words });
    words = "";
  };
  const pairs = new Map<Token, "bold" | "italic" | "underline">();
  const begin = (key: "bold" | "italic" | "underline", text: string) => {
    const token = { text };
    tokens.push(token);
    open[key] = token;
  };
  const end = (key: "bold" | "italic" | "underline", text: string) => {
    const token: Token = { text, off: key };
    tokens.push(token);
    pairs.set(open[key]!, key);
    open[key] = undefined;
  };
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === "\\" && /[!-/:-@[-`{-~]/.test(line[i + 1] ?? "")) {
      words += line[++i];
      continue;
    }
    if (c !== "*" && c !== "_") {
      words += c;
      continue;
    }
    let n = 1;
    while (line[i + n] === c) n++;
    const canClose = !!line[i - 1]?.trim(),
      canOpen = !!line[i + n]?.trim();
    i += n - 1;
    flush();
    if (c === "_") {
      if (n === 1 && open.underline && canClose) end("underline", "_");
      else if (n === 1 && !open.underline && canOpen) begin("underline", "_");
      else words += "_".repeat(n);
      continue;
    }
    if (n === 2 && !open.bold && canOpen) {
      begin("bold", "**");
      continue;
    }
    if (canClose && open.bold && n > 1) {
      end("bold", "**");
      n -= 2;
    }
    if (canClose && open.italic && n > 0) {
      end("italic", "*");
      n--;
    }
    if (canOpen && !open.bold && (n === 2 || n === 3)) {
      begin("bold", "**");
      n -= 2;
    }
    if (canOpen && !open.italic && n === 1) {
      begin("italic", "*");
      n = 0;
    }
    words += "*".repeat(n);
  }
  flush();
  const out: Inline[] = [];
  let style: Style = {};
  for (const token of tokens) {
    const on = pairs.get(token);
    if (on) style = { ...style, [on]: true };
    else if (token.off) {
      style = { ...style };
      delete style[token.off];
    } else addText(out, token.text, style);
  }
  return out;
}
const escapeWords = (text: string) =>
  text
    .replace(/\\(?=[!-/:-@[-`{-~])/g, "\\\\")
    .replace(/[*_]+/g, (marks, at: number) =>
      /\s/.test(text[at - 1] ?? "") && /\s/.test(text[at + marks.length] ?? "")
        ? marks
        : marks.replace(/./g, "\\$&"),
    )
    .replaceAll("[[", "\\[\\[");
/** One line of runs with Fountain emphasis. */
export function emphasize(inline: Inline[]) {
  // Marks can't stand next to a space, so spaces move outside them.
  const runs: Inline[] = [];
  for (const part of inline) {
    if (!isRun(part)) {
      if (isNote(part)) runs.push(part);
      continue;
    }
    const { text, bold, italic, underline } = part;
    const words = text.trim();
    if (!words) {
      addText(runs, text);
      continue;
    }
    const at = text.indexOf(words);
    addText(runs, text.slice(0, at));
    addText(runs, words, {
      ...(bold ? { bold } : {}),
      ...(italic ? { italic } : {}),
      ...(underline ? { underline } : {}),
    });
    addText(runs, text.slice(at + words.length));
  }
  const sign = (mark: keyof Style) =>
    mark === "bold" ? "**" : mark === "italic" ? "*" : "_";
  return nested(runs, {
    on: sign,
    off: sign,
    text: (run) => escapeWords(run.text),
    br: "",
    note: ({ note }) => {
      const words = inlineText(note, " ").trim().replaceAll("]]", "] ]");
      return words && "[[" + words + "]]";
    },
  }).replaceAll("/*", "\\/*");
}

// Lines as elements

const joined = new Set<Kind>(["action", "dialogue", "lyric", "centered"]);
/** Kinds after which the next line needs no blank line of its own. */
const structural = new Set<Kind>([
  "heading",
  "section",
  "synopsis",
  "page",
  "note",
]);
/** The space before an action line, which a screenplay keeps. */
const indent = (space: string) =>
  space.replace(/\t/g, "    ").replace(/[^\S\u00a0]/g, "\u00a0");
/** Fountain text without title page, notes and boneyard, as elements. */
export function scriptElements(source: string | string[]): Element[] {
  const lines =
    typeof source === "string"
      ? source.replace(/\r\n?/g, "\n").split("\n")
      : source;
  const out: Element[] = [];
  let previous: Kind = "action",
    above = true,
    // Empty lines a speech holds, which count if the same speech goes on.
    gap = 0;
  for (const [i, line] of lines.entries()) {
    const last = out.at(-1);
    if (!line.trim()) {
      // Two spaces keep a speech together over an empty line.
      if (
        !above &&
        (previous === "dialogue" || previous === "lyric") &&
        /^[ \t]{2,}$/.test(line) &&
        lines[i + 1]?.trim()
      ) {
        gap++;
        continue;
      }
      above = true;
      previous = "action";
      continue;
    }
    const { kind, from, to, level, dual, alone } = read(line, {
      previous,
      above: above || structural.has(previous),
      below: !lines[i + 1]?.trim(),
    });
    const inline: Inline[] = [];
    if (kind === "action" && from)
      addText(inline, indent(line.slice(0, from).replace("!", "")));
    for (const run of emphasis(line.slice(from, to)))
      if (isRun(run)) addText(inline, run.text, run);
    if (!above && last?.kind === kind && joined.has(kind)) {
      for (; gap >= 0; gap--) last.inline.push({ br: true });
      append(last.inline, inline);
    } else
      out.push({
        kind,
        inline,
        ...(level ? { level } : {}),
        ...(dual ? { dual } : {}),
        ...(alone ? { alone } : {}),
      });
    previous = after({ kind, alone });
    above = false;
    gap = 0;
  }
  return out;
}

/** The characters from one place to another, with their style. */
function part(inline: Inline[], from: number, to: number) {
  const out: Inline[] = [];
  let at = 0;
  for (const run of inline) {
    if (!isRun(run)) {
      if (isNote(run) && at >= from && at <= to) out.push(run);
      continue;
    }
    const { text, ...style } = run;
    addText(
      out,
      text.slice(Math.max(0, from - at), Math.max(0, to - at)),
      style,
    );
    at += text.length;
  }
  return out;
}
/** Editor paragraphs as elements. A paragraph can hold several lines. */
export function blockElements(blocks: Block[]): Element[] {
  const out: Element[] = [];
  let previous: Kind = "action";
  const paragraph = (inline: Inline[], centered = false, title = false) => {
    let above = true,
      gap = 0;
    for (const line of inlineLines(inline)) {
      const text = inlineText(line);
      if (!text.trim()) {
        gap++;
        continue;
      }
      const reading: Reading = centered
        ? { kind: "centered", from: 0, to: text.length }
        : read(text, { previous, above });
      // A heading inside a scene is no name, whatever its capitals. "#1 fan"
      // is only text, as sections are stored as headings.
      if ((title && reading.kind !== "heading") || reading.kind === "section")
        Object.assign(reading, { kind: "action", from: 0, to: text.length });
      const { kind, from, to, level, dual, alone } = reading;
      const words = part(line, from, to);
      const space = text.slice(0, from).replace("!", "");
      if (kind === "action" && space.includes("\u00a0"))
        words.unshift({ text: indent(space) });
      const last = out.at(-1);
      if (!above && last?.kind === kind && joined.has(kind)) {
        for (; gap >= 0; gap--) last.inline.push({ br: true });
        append(last.inline, words);
      } else
        out.push({
          kind,
          inline: words,
          ...(level ? { level } : {}),
          ...(dual ? { dual } : {}),
          ...(alone ? { alone } : {}),
        });
      previous = after(reading);
      above = false;
      gap = 0;
    }
    if (above) previous = "action";
  };
  const plain = (text: string) => {
    previous = "action";
    for (const line of text.split("\n"))
      if (line.trim()) out.push({ kind: "action", inline: [{ text: line }] });
  };
  const walk = (list: Block[], lead = "") => {
    for (const block of list) {
      if (block.type === "paragraph")
        paragraph(
          lead ? [{ text: lead }, ...block.inline] : block.inline,
          block.align === "center",
        );
      else if (block.type === "heading") {
        previous = "action";
        paragraph(block.inline, block.align === "center", true);
        previous = "action";
      } else if (block.type === "list")
        for (const [i, item] of block.items.entries())
          walk(item, block.ordered ? block.start + i + ". " : "- ");
      else if (block.type === "quote") walk(block.blocks);
      else if (block.type === "table")
        for (const row of block.rows)
          plain(row.map((cell) => cellText(cell.blocks)).join(" | "));
      else if (block.type === "code") plain(block.text);
      else if (block.type === "break") {
        out.push({ kind: "page", inline: [] });
        previous = "action";
      }
      lead = "";
    }
  };
  walk(blocks);
  return out;
}
const cellText = (blocks: Block[]) =>
  blocks
    .map((b) =>
      b.type === "paragraph" || b.type === "heading"
        ? inlineText(b.inline, " ")
        : "",
    )
    .join(" ");

/** Whether a line is read as this kind, with all its words, without a mark. */
function plainly(row: Inline[], kind: Kind, place: Place) {
  const text = inlineText(row);
  if (!text.trim()) return true;
  const reading = read(text, place);
  return (
    reading.kind === kind && reading.to - reading.from === text.trim().length
  );
}
const forced = { action: "!", character: "@", heading: ".", transition: "> " };
/** A line with its mark. ".hack" becomes ". .hack", as ".." is no heading. */
const withMark = (row: Inline[], kind: keyof typeof forced): Inline[] => [
  {
    text:
      forced[kind] +
      (kind === "heading" && inlineText(row).startsWith(".") ? " " : ""),
  },
  ...row,
];
const withBreaks = (rows: Inline[][]) => {
  const out: Inline[] = [];
  rows.forEach((row, i) => {
    if (i) out.push({ br: true });
    append(out, row);
  });
  return out;
};
/**
 * Elements as editor paragraphs, one for each. A mark such as "!" is kept
 * where the words alone would be read as something else.
 */
export function scriptBlocks(elements: Element[], marks = true): Block[] {
  const out: Block[] = [];
  let previous: Kind = "action",
    last: Kind | undefined;
  const push = (inline: Inline[], align?: "center") =>
    out.push({
      type: "paragraph",
      inline: [...inline],
      ...(align ? { align } : {}),
    });
  for (const { kind, inline, level, dual, alone } of elements) {
    const spoken =
      kind === "dialogue" || kind === "aside" || (kind === "lyric" && !alone);
    // Sung and spoken lines of one speech share a paragraph.
    const goesOn =
      (kind === "dialogue" && last === "lyric") ||
      (kind === "lyric" && !alone && last === "dialogue");
    last = kind;
    if (
      marks &&
      (previous === "character" || previous === "aside") &&
      !spoken
    ) {
      // Nobody speaks here. An empty line keeps the next one out of a speech.
      push([]);
      previous = "action";
    }
    if (kind === "page") {
      out.push({ type: "break" });
      previous = "action";
      continue;
    }
    if (kind === "section") {
      out.push({ type: "heading", level: Math.min(3, level ?? 3), inline });
      previous = "action";
      continue;
    }
    if (!marks && (kind === "synopsis" || kind === "note")) continue;
    let line = inline;
    if (marks) {
      const place = { previous, above: true };
      if (kind === "action")
        line = withBreaks(
          inlineLines(inline).map((row, i) =>
            plainly(row, kind, i ? { previous: kind, above: false } : place)
              ? row
              : withMark(row, kind),
          ),
        );
      else if (
        kind === "character" ||
        kind === "heading" ||
        kind === "transition"
      ) {
        if (!plainly(inline, kind, place)) line = withMark(inline, kind);
        if (dual) line = [...line, { text: " ^" }];
      } else if (kind === "lyric")
        line = withBreaks(
          inlineLines(inline).map((row) =>
            row.length ? [{ text: "~" }, ...row] : row,
          ),
        );
      else if (kind === "synopsis") line = [{ text: "= " }, ...inline];
      else if (kind === "note")
        line = [{ text: "[[" }, ...inline, { text: "]]" }];
    }
    const before = out.at(-1);
    if (goesOn && before?.type === "paragraph") {
      before.inline.push({ br: true });
      append(before.inline, line);
    } else push(line, kind === "centered" ? "center" : undefined);
    previous = after({ kind, alone });
  }
  return out;
}

// Signs that belong to Markdown and not to a screenplay.
const markdownSigns =
  /^(?:#{1,6} |[-+*] |\d{1,9}[.)] |>(?=.*\p{Ll})(?!.*<\s*$)|```|\|)|\]\(|<\/?[a-zA-Z]/mu;
/**
 * Whether a Markdown scene is really a screenplay, as Fountain files were
 * stored before they became editor paragraphs.
 */
export function isScript(body: string) {
  if (!/\p{Lu}/u.test(body)) return false;
  const elements = scriptElements(body);
  const speeches = elements.filter(
    (e, i) =>
      e.kind === "character" &&
      /^(?:dialogue|aside|lyric)$/.test(elements[i + 1]?.kind ?? "") &&
      // "- MILK" is a list.
      !markdownSigns.test(inlineText(e.inline)),
  ).length;
  if (speeches && speeches * 4 >= elements.length) return true;
  if (markdownSigns.test(body)) return false;
  // "_word_" is underlined in a screenplay and italic in Markdown.
  if (speeches) return speeches > 1 || !/(?<!\w)_\w/.test(body);
  return elements.some(
    (e) =>
      e.kind === "heading" && /^(?:INT|EXT|I\/E)\b/.test(inlineText(e.inline)),
  );
}
/** A Markdown scene that is really a screenplay, as editor paragraphs. */
export const scriptHtml = (body: string) =>
  isScript(body) ? toHtml(scriptBlocks(scriptElements(body))) : undefined;
