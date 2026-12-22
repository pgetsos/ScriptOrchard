import {
  addText,
  append,
  inlineLines,
  inlineText,
  isRun,
  nested,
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
};

const place = /^(?:INT\.?\/EXT|EXT\.?\/INT|INT|EXT|I\/E|EST)(?:\.|\s)/i;
const loud = /^(?:INT|EXT|I\/E|EST)\b/;
/** Whether a line opens a scene, such as "INT. LIGHTHOUSE - NIGHT". */
export const isHeading = (text: string) => place.test(text.trim());
const capitals = (text: string) =>
  /\p{Lu}/u.test(text) && text.toUpperCase() === text;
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
  if (value.length > 2 && /^=+$/.test(value)) return as("page", value.length);
  if (value[0] === "~") return as("lyric", 1);
  const waiting = previous === "character" || previous === "aside";
  if (waiting || (!above && (previous === "dialogue" || previous === "lyric")))
    return as(value[0] === "(" && value.endsWith(")") ? "aside" : "dialogue");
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
  const words = bare(value);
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
    (cut.test(words) ||
      fades.test(words) ||
      (words.endsWith(" TO:") && capitals(words)))
  )
    return as("transition");
  if (below === undefined && value[0] === "(" && value.endsWith(")"))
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
/** What a paragraph is in the scene editor, given the one before it. */
export function cue(text: string, previous: Cue = "action"): Cue {
  if (!text.trim()) return "action";
  const { kind } = read(text, { previous, above: true });
  if (kind === "lyric")
    return previous === "action" ||
      previous === "heading" ||
      previous === "transition"
      ? "action"
      : "dialogue";
  return kind === "centered" ||
    kind === "page" ||
    kind === "section" ||
    kind === "synopsis" ||
    kind === "note"
    ? "action"
    : kind;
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
  const runs: Run[] = [];
  for (const part of inline) {
    if (!isRun(part)) continue;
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
/** Fountain text without title page, notes and boneyard, as elements. */
export function scriptElements(source: string | string[]): Element[] {
  const lines =
    typeof source === "string"
      ? source.replace(/\r\n?/g, "\n").split("\n")
      : source;
  const out: Element[] = [];
  let previous: Kind = "action",
    above = true;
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
        last!.inline.push({ br: true });
        continue;
      }
      above = true;
      previous = "action";
      continue;
    }
    const { kind, from, to, level, dual } = read(line, {
      previous,
      above: above || structural.has(previous),
      below: !lines[i + 1]?.trim(),
    });
    const inline = emphasis(line.slice(from, to));
    if (!above && last?.kind === kind && joined.has(kind))
      append(last.inline, [{ br: true }, ...inline]);
    else
      out.push({
        kind,
        inline,
        ...(level ? { level } : {}),
        ...(dual ? { dual } : {}),
      });
    previous = kind;
    above = false;
  }
  return out;
}

/** The characters from one place to another, with their style. */
function part(inline: Inline[], from: number, to: number) {
  const out: Inline[] = [];
  let at = 0;
  for (const run of inline) {
    if (!isRun(run)) continue;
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
  const paragraph = (inline: Inline[], centered = false) => {
    let above = true,
      empty = true;
    for (const line of inlineLines(inline)) {
      const text = inlineText(line);
      if (!text.trim()) {
        if (!above && joined.has(previous))
          out.at(-1)!.inline.push({ br: true });
        continue;
      }
      empty = false;
      const reading: Reading = centered
        ? { kind: "centered", from: 0, to: text.length }
        : read(text, { previous, above });
      const { kind, from, to, level, dual } = reading;
      const words = part(line, from, to);
      if (!above && out.at(-1)?.kind === kind && joined.has(kind))
        append(out.at(-1)!.inline, [{ br: true }, ...words]);
      else
        out.push({
          kind,
          inline: words,
          ...(level ? { level } : {}),
          ...(dual ? { dual } : {}),
        });
      previous = kind;
      above = false;
    }
    if (empty) previous = "action";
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
        paragraph(block.inline, block.align === "center");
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

/**
 * Elements as editor paragraphs, one for each. A mark such as "!" is kept
 * where the words alone would be read as something else.
 */
export function scriptBlocks(elements: Element[], marks = true): Block[] {
  const out: Block[] = [];
  let previous: Cue = "action",
    last: Kind | undefined;
  const push = (inline: Inline[], align?: "center") =>
    out.push({ type: "paragraph", inline, ...(align ? { align } : {}) });
  for (const { kind, inline, level, dual } of elements) {
    // Sung and spoken lines of one speech share a paragraph.
    const goesOn =
      (kind === "dialogue" || kind === "lyric") &&
      (last === "dialogue" || last === "lyric");
    last = kind;
    if (
      marks &&
      (previous === "character" || previous === "aside") &&
      !["dialogue", "aside", "lyric"].includes(kind)
    ) {
      // Nobody speaks here. An empty line keeps the next one out of a speech.
      push([]);
      previous = "action";
    }
    if (kind === "page") {
      out.push({ type: "break" });
      continue;
    }
    if (kind === "section") {
      out.push({ type: "heading", level: Math.min(3, level ?? 3), inline });
      previous = "action";
      continue;
    }
    if (!marks) {
      const before = out.at(-1);
      if (goesOn && before?.type === "paragraph")
        before.inline = [...before.inline, { br: true }, ...inline];
      else if (kind !== "synopsis" && kind !== "note")
        push(inline, kind === "centered" ? "center" : undefined);
      continue;
    }
    const text = inlineText(inline);
    const reads = (mark = "") => cue(mark + text, previous);
    const prefix = (mark: string): Inline[] => [{ text: mark }, ...inline];
    let line = inline,
      then: Cue = kind === "lyric" ? "dialogue" : "action";
    if (kind === "lyric") {
      line = [{ text: "~" }];
      for (const v of inline)
        line.push(v, ...("br" in v ? [{ text: "~" }] : []));
      then = cue("~", previous);
    } else if (kind === "synopsis") line = prefix("= ");
    else if (kind === "note")
      line = [{ text: "[[" }, ...inline, { text: "]]" }];
    else if (kind === "centered") {
      push(inline, "center");
      previous = cue(text, previous);
      continue;
    } else if (kind === "aside" || kind === "dialogue") then = reads();
    else {
      then = kind;
      if (reads() !== kind)
        line = prefix(
          { action: "!", character: "@", heading: ".", transition: "> " }[kind],
        );
      if (dual) line = [...line, { text: " ^" }];
    }
    const before = out.at(-1);
    if (goesOn && before?.type === "paragraph")
      before.inline = [...before.inline, { br: true }, ...line];
    else {
      push(line);
      previous = then;
    }
  }
  return out;
}

// Signs that belong to Markdown and not to a screenplay.
const markdownSigns = /^(?:#{1,6} |[-+*] |\d{1,9}[.)] |> |```|\|)|(?<!\w)_\w/m;
/**
 * Whether a Markdown scene is really a screenplay, as Fountain files were
 * stored before they became editor paragraphs.
 */
export function isScript(body: string) {
  if (!/\p{Lu}/u.test(body)) return false;
  const elements = scriptElements(body);
  if (
    elements.some(
      (e) => e.kind === "heading" && loud.test(inlineText(e.inline)),
    )
  )
    return true;
  const speeches = elements.filter(
    (e, i) =>
      e.kind === "character" &&
      /^(?:dialogue|aside)$/.test(elements[i + 1]?.kind ?? ""),
  ).length;
  return (
    speeches > 0 &&
    (speeches * 4 >= elements.length || !markdownSigns.test(body))
  );
}
