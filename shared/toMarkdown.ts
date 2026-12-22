import {
  addText,
  inlineLines,
  isRun,
  nested,
  type Block,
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
    .replace(/\[(?=[^\][]{0,999}\][([:])/g, "\\[")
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
};

function lineMarkdown(line: Inline[], { rich }: Options) {
  // Spaces at the edge of a mark move outside it: "**word **" is not bold.
  const runs: Run[] = [];
  for (const part of line) {
    if (!isRun(part)) continue;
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
    const [, before, words, after] = /^(\s*)([^]*?)(\s*)$/.exec(text)!;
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
  function sign(run: Run, kind: "bold" | "italic") {
    const at = runs.indexOf(run);
    let end = at;
    while (
      runs[end + 1]?.[kind] &&
      outer[kind].every((key) => runs[end + 1][key] === run[key])
    )
      end++;
    const before = runs[at - 1]?.text.at(-1) ?? "",
      after = runs[end + 1]?.text[0] ?? "";
    const joined = word.test(before) || word.test(after);
    // Signs beside punctuation inside a word are not read as formatting.
    if (
      (mark.test(run.text[0]) && word.test(before)) ||
      (mark.test(runs[end].text.at(-1)!) && word.test(after))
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
  });
  return escapeStart(out.trim());
}
const inlineMarkdown = (inline: Inline[], options: Options) =>
  inlineLines(inline)
    .map((line) => lineMarkdown(line, options))
    .join("  \n");

const indent = (text: string, by: string) =>
  text.replace(/\n(?=[^\n])/g, "\n" + by);

export function toMarkdown(blocks: Block[], options: Options = {}): string {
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
        return toMarkdown(block.blocks, options)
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
            toMarkdown(cell.blocks, options)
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
      default:
        return "";
    }
  };
  return blocks.map(write).filter(Boolean).join("\n\n");
}
