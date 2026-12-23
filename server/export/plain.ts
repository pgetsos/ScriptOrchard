import {
  inlineText,
  isNote,
  type Block,
  type Inline,
} from "../../shared/doc.ts";
import { printed, type Edition } from "./edition.ts";

/** A line of text, with the numbers of its notes. The notes go to `notes`. */
function lineText(inline: Inline[], notes: string[]) {
  return inlineText(
    inline.map((part) =>
      isNote(part)
        ? { text: `[${notes.push(inlineText(part.note).trim())}]` }
        : part,
    ),
  );
}
const indent = (text: string, by: string) =>
  text.replace(/\n(?=[^\n])/g, "\n" + by);
function blockText(block: Block, notes: string[]): string {
  const all = (blocks: Block[], gap = "\n\n") =>
    blocks
      .map((b) => blockText(b, notes))
      .filter(Boolean)
      .join(gap);
  switch (block.type) {
    case "paragraph":
    case "heading":
      return lineText(block.inline, notes).trim();
    case "list":
      return block.items
        .map((item, i) => {
          const sign = block.ordered ? block.start + i + ". " : "- ";
          return sign + indent(all(item, "\n"), " ".repeat(sign.length));
        })
        .join("\n");
    case "quote":
      return indent("\n" + all(block.blocks), "    ").slice(1);
    case "table":
      return block.rows
        .map((row) =>
          row.map((cell) => all(cell.blocks).replace(/\n+/g, " ")).join(" | "),
        )
        .join("\n");
    case "break":
      return "* * *";
    case "image":
      return [
        block.alt && "[" + block.alt + "]",
        lineText(block.caption ?? [], notes),
      ]
        .filter(Boolean)
        .join("\n");
    case "code":
      return block.text;
  }
}

/** The words and nothing else, for programs that know no formatting. */
export function plainFile(e: Edition) {
  let out = e.title;
  // More space stands above larger parts, so that they can be told apart.
  const add = (text: string, space = 1) => {
    if (text) out += "\n".repeat(space + 1) + text;
  };
  if (e.author) add((e.words.by ? e.words.by + " " : "") + e.author);
  for (const act of e.acts) {
    add(act.name ?? "", 5);
    for (const chapter of act.chapters) {
      const notes: string[] = [];
      add(chapter.name, 4);
      for (const [i, { title, blocks }] of printed(chapter, e).entries()) {
        if (i) add("* * *");
        add(title);
        for (const block of blocks) add(blockText(block, notes));
      }
      for (const [i, note] of notes.entries()) add(`[${i + 1}] ${note}`);
    }
  }
  return Buffer.from(out + "\n");
}
