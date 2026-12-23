import {
  addText,
  inlineLines,
  isNote,
  isRun,
  nested,
  pictureId,
  safeLink,
  type Block,
  type Image,
  type Inline,
  type Mark,
  type Run,
  type Style,
} from "./doc.ts";

// Blocks as Markdown. Only characters that Markdown would read as formatting
// are escaped, so "[ok]" and "snake_case" stay as they were written.

const word = /[\p{L}\p{N}]/u,
  mark = /[\p{P}\p{S}]/u;
const blank = (char = "") => !char.trim();

function escapeText(text: string) {
  return text
    .replace(/\\(?=[!-/:-@[-`{-~])/g, "\\\\")
    .replaceAll("`", "\\`")
    .replace(/\*/g, (star, at: number) =>
      blank(text[at - 1]) && blank(text[at + 1]) ? star : "\\*",
    )
    .replace(/_/g, (line, at: number) =>
      word.test(text[at - 1] ?? "") && word.test(text[at + 1] ?? "")
        ? line
        : "\\_",
    )
    .replaceAll("~~", "\\~~")
    .replace(/\[(?=\^|[^\][]{0,999}\][([:])/g, "\\[")
    .replace(/<(?=[a-z/!?])/gi, "\\<")
    .replace(/&(?=#?\w{1,31};)/g, "&amp;");
}
/** Escapes a line start that would become a heading, list, quote or rule. */
const escapeStart = (line: string) =>
  line
    .replace(/^(#{1,6})(?=\s|$)/, "\\$1")
    .replace(/^([-+*])(?=\s|$)/, "\\$1")
    .replace(/^>/, "\\>")
    .replace(/^(\d{1,9})([.)])(?=\s|$)/, "$1\\$2")
    .replace(/^(?=-(?:[-\s])*$|=+\s*$|~{3})/, "\\");

const tags: Partial<Record<Mark, string>> = {
  underline: "u",
  sub: "sub",
  sup: "sup",
};
type Options = {
  /** Keep underline, sub and superscript, which Markdown has no signs for. */
  rich?: boolean;
  /** Added to heading levels, so scene headings stay below chapters. */
  deeper?: number;
  /**
   * Where the text of footnotes goes, ready to be written below a chapter.
   * Without it the notes follow the blocks. Numbers go on from its length.
   */
  notes?: string[];
  /** The address of a picture, or "" for one the file can't show. */
  picture?: (image: Image) => string;
};
type Writing = Options & { notes: string[] };

function lineMarkdown(line: Inline[], options: Writing): string {
  const { rich } = options;
  // Spaces at the edge of a mark move outside it: "**word **" is not bold.
  const runs: Inline[] = [];
  for (const part of line) {
    if (!isRun(part)) {
      if (isNote(part) && part.note.length) runs.push(part);
      continue;
    }
    const {
      text,
      highlight: _h,
      lang: _l,
      underline,
      sub,
      sup,
      ...basic
    } = part;
    const style: Style = rich
      ? {
          ...basic,
          ...(underline ? { underline } : {}),
          ...(sub ? { sub } : {}),
          ...(sup ? { sup } : {}),
        }
      : basic;
    // A pattern for both ends would take minutes on a long row of spaces.
    const words = text.trim(),
      start = text.length - text.trimStart().length;
    const before = text.slice(0, start),
      after = text.slice(start + words.length);
    if (!words) {
      addText(runs, text, {});
      continue;
    }
    addText(runs, before, {});
    addText(runs, words, style);
    addText(runs, after, {});
  }
  // A group is a stretch that one pair of signs encloses.
  const signs = new Map<Run, { bold?: string; italic?: string }>();
  const outer = { bold: ["link"], italic: ["link", "bold"] } as const;
  const places = new Map(runs.map((run, i) => [run, i]));
  /** The number of a note, "[^1]", is punctuation to what stands beside it. */
  const edge = (part: Inline | undefined, at: 0 | -1) =>
    !part ? "" : isRun(part) ? part.text.at(at)! : "[";
  function sign(run: Run, kind: "bold" | "italic") {
    const at = places.get(run)!;
    let end = at;
    for (;;) {
      const next = runs[end + 1];
      if (!next || !isRun(next) || !next[kind]) break;
      if (outer[kind].some((key) => next[key] !== run[key])) break;
      end++;
    }
    const before = edge(runs[at - 1], -1),
      after = edge(runs[end + 1], 0);
    const joined = word.test(before) || word.test(after);
    // Signs beside punctuation inside a word are not read as formatting.
    if (
      (mark.test(run.text[0]) && word.test(before)) ||
      (mark.test(edge(runs[end], -1)) && word.test(after))
    )
      return "<" + (kind === "bold" ? "strong" : "em") + ">";
    return kind === "bold" ? "**" : joined ? "*" : "_";
  }
  const out = nested(runs, {
    on: (kind, run) => {
      if (kind === "bold" || kind === "italic") {
        const chosen = sign(run, kind);
        signs.set(run, { ...signs.get(run), [kind]: chosen });
        return chosen;
      }
      if (kind === "strike") return "~~";
      if (kind === "link") return "[";
      if (kind === "code") return "`";
      return "<" + tags[kind] + ">";
    },
    off: (kind, run) => {
      if (kind === "bold" || kind === "italic")
        return signs.get(run)![kind]!.replace("<", "</");
      if (kind === "strike") return "~~";
      if (kind === "link")
        return (
          "](" +
          run.link!.replace(/[()]/g, (c) => (c === "(" ? "%28" : "%29")) +
          ")"
        );
      if (kind === "code") return "`";
      return "</" + tags[kind] + ">";
    },
    text: (run) =>
      run.code ? run.text.replaceAll("`", "'") : escapeText(run.text),
    br: "",
    note({ note }) {
      const n = options.notes.push("");
      const text = indent(inlineMarkdown(note, options), "    ");
      options.notes[n - 1] = `[^${n}]: ${text}`;
      return `[^${n}]`;
    },
  });
  return escapeStart(out.trim());
}
const inlineMarkdown = (inline: Inline[], options: Writing) =>
  inlineLines(inline)
    .map((line) => lineMarkdown(line, options))
    .join("  \n");

const indent = (text: string, by: string) =>
  text.replace(/\n(?=[^\n])/g, "\n" + by);

/** An address the reader of a file may be able to open. */
const known = ({ src }: Image) =>
  pictureId(src) || safeLink(src) ? src : undefined;
function pictureMarkdown(image: Image, options: Writing) {
  const { alt = "", caption = [] } = image;
  const address = (options.picture ?? known)(image)?.replace(
    /[\s()<>\\]/g,
    (c) => "%" + c.charCodeAt(0).toString(16).padStart(2, "0"),
  );
  // Where the picture can't be shown, its description stands for it.
  const words = escapeText(alt.replace(/\s+/g, " ").trim()).replace(
    /(?<!\\)[[\]]/g,
    "\\$&",
  );
  return [
    address ? `![${words}](${address})` : words && `[${words}]`,
    inlineMarkdown(caption, options),
  ]
    .filter(Boolean)
    .join("\n\n");
}

export function toMarkdown(blocks: Block[], options: Options = {}): string {
  const notes = options.notes ?? [];
  const text = blocksMarkdown(blocks, { ...options, notes });
  return options.notes ? text : [text, ...notes].filter(Boolean).join("\n\n");
}
function blocksMarkdown(blocks: Block[], options: Writing): string {
  const write = (block: Block): string => {
    switch (block.type) {
      case "paragraph":
        return inlineMarkdown(block.inline, options);
      case "heading":
        return (
          "#".repeat(Math.min(6, block.level + (options.deeper ?? 0))) +
          " " +
          inlineMarkdown(block.inline, options).replace(/\s*\n/g, " ")
        );
      case "list":
        return block.items
          .map((item, i) => {
            const sign = block.ordered ? block.start + i + ". " : "- ";
            const tight = item.every(
              (b, n) => b.type === "list" || (!n && b.type === "paragraph"),
            );
            return (
              sign +
              indent(
                item.map(write).join(tight ? "\n" : "\n\n"),
                " ".repeat(sign.length),
              )
            );
          })
          .join("\n");
      case "quote":
        return blocksMarkdown(block.blocks, options)
          .split("\n")
          .map((line) => (line ? "> " + line : ">"))
          .join("\n");
      case "table": {
        const width = Math.max(1, ...block.rows.map((row) => row.length));
        const row = (cells: string[]) =>
          "| " +
          Array.from({ length: width }, (_, i) => cells[i] ?? "").join(" | ") +
          " |";
        const [head, ...body] = block.rows.map((cells) =>
          cells.map((cell) =>
            blocksMarkdown(cell.blocks, options)
              .replace(/\s*\n+/g, "<br>")
              .replaceAll("|", "\\|"),
          ),
        );
        return [
          row(head),
          row(Array.from({ length: width }, () => "---")),
          ...body.map(row),
        ].join("\n");
      }
      case "break":
        // "* * *" separates scenes in a full manuscript.
        return "***";
      case "code": {
        const fence = "`".repeat(
          Math.max(2, ...(block.text.match(/`+/g) ?? []).map((s) => s.length)) +
            1,
        );
        return fence + "\n" + block.text + "\n" + fence;
      }
      case "image":
        return pictureMarkdown(block, options);
    }
  };
  return blocks.map(write).filter(Boolean).join("\n\n");
}
