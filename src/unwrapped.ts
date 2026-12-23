import { blockTags, scanHtml } from "../shared/text.ts";

/**
 * HTML without the line feeds of the file it came from. The editor keeps every
 * space that somebody typed, and would keep these as line breaks. They become
 * one space between words and nothing at the ends of a paragraph, as in a
 * browser. In code they are part of the text.
 */
export function unwrapped(html: string) {
  if (!/[\r\n]/.test(html)) return html;
  let out = "",
    code = 0,
    // Whether a space would be the first here, or the second.
    spaced = true,
    waiting = false;
  scanHtml(
    html,
    (text) => {
      if (code) return void (out += text);
      let line = text.replace(/[ \t\f]*[\r\n][ \t\f\r\n]*/g, "\n");
      if (spaced || waiting) line = line.replace(/^\n/, "");
      if (!line) return;
      if (waiting) out += " ";
      waiting = line.endsWith("\n");
      if (waiting) line = line.slice(0, -1);
      out += line.replaceAll("\n", " ");
      spaced = /[ \t]$/.test(line);
    },
    (name, closing, source) => {
      if (name === "pre") code = closing ? 0 : 1;
      if (blockTags.has(name)) spaced = true;
      else if (waiting) {
        out += " ";
        spaced = true;
      }
      waiting = false;
      out += source;
    },
  );
  return out;
}
