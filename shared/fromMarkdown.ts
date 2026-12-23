import { Lexer, marked } from "marked";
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
 * Each quotation and each list inside another is read again from its start.
 * Hundreds inside each other could take minutes, so this stops after 20 times
 * the length of the text. Outlines that people write stay far below that.
 */
class Patient extends Lexer {
  left = 0;
  override lex(markdown: string) {
    this.left = 500_000 + 20 * markdown.length;
    return super.lex(markdown);
  }
  override blockTokens(...given: Parameters<Lexer["blockTokens"]>): any {
    this.left -= given[0].length;
    if (this.left < 0) throw Error("Nested too deeply");
    return super.blockTokens(...given);
  }
}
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
    html = marked.parser(new Patient().lex(markdown));
  } catch {
    // Nested too deeply to read as Markdown. The words still count.
    return plain(finish(markdown));
  }
  return fromHtml(finish(html));
}
