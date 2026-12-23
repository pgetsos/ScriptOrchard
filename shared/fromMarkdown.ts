import { marked } from "marked";
import { cleanText, fromHtml, type Block, type Inline } from "./doc.ts";

const plain = (text: string): Block[] =>
  text
    .split(/\n[ \t]*\n/)
    .map((part) => cleanText(part).trim())
    .filter(Boolean)
    .map((part) => ({
      type: "paragraph",
      inline: part
        .split("\n")
        .flatMap((line, i): Inline[] => [
          ...(i ? [{ br: true } as const] : []),
          { text: line },
        ]),
    }));
/**
 * Whether a paragraph has more emphasis marks than anyone types. Pairing them
 * takes marked a time that grows with their square.
 */
const crowded = (markdown: string) =>
  markdown
    .split(/\n[ \t]*\n/)
    .some((part) => (part.match(/[*_]+/g)?.length ?? 0) > 400);
/**
 * Markdown as blocks, read the way the editor opens a Markdown scene. `finish`
 * can change the text before it is taken apart.
 */
export function fromMarkdown(
  markdown: string,
  finish = (text: string) => text,
): Block[] {
  if (crowded(markdown)) return plain(finish(markdown));
  let html: string;
  try {
    html = marked.parse(markdown, { async: false });
  } catch {
    // Nested too deeply to read as Markdown. The words still count.
    return plain(finish(markdown));
  }
  return fromHtml(finish(html));
}
