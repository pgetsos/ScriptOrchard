import { toMarkdown } from "../../shared/toMarkdown.ts";
import { printed, type Edition } from "./edition.ts";

/** The manuscript as plain text that other programs can format again. */
export function markdownFile(e: Edition) {
  const line = (level: number, text: string) =>
    "#".repeat(level) +
    " " +
    toMarkdown([{ type: "paragraph", inline: [{ text }] }]);
  const parts = [line(1, e.title)];
  if (e.author) parts.push((e.words.by ? e.words.by + " " : "") + e.author);
  const notes: string[] = [];
  let printedNotes = 0;
  for (const act of e.acts) {
    if (act.name) parts.push(line(2, act.name));
    for (const chapter of act.chapters) {
      parts.push(line(3, chapter.name));
      for (const [i, { title, blocks }] of printed(chapter, e).entries()) {
        if (title) parts.push(line(4, title));
        else if (i) parts.push("* * *");
        parts.push(toMarkdown(blocks, { rich: true, deeper: 4, notes }));
      }
      // Notes follow their chapter, and count on through the book.
      parts.push(...notes.slice(printedNotes));
      printedNotes = notes.length;
    }
  }
  return Buffer.from(parts.filter(Boolean).join("\n\n") + "\n");
}
