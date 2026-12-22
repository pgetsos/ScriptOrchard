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
/** Markdown as blocks, read the way the editor opens a Markdown scene. */
export function fromMarkdown(markdown: string): Block[] {
  let html: string;
  try {
    html = marked.parse(markdown, { async: false });
  } catch {
    // Nested too deeply to read as Markdown. The words still count.
    return plain(markdown);
  }
  return fromHtml(html);
}
