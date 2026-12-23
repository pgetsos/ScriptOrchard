import { noteParts, pictureParts } from "../shared/noteParts.ts";
import { htmlText } from "../shared/text.ts";

// A model gets a scene as Markdown and returns it as Markdown, where a footnote
// is only its number and a picture only its address. This puts the ones of the
// scene back in their places.

const sign = (kind: "note" | "picture", n: number) =>
  (kind === "note" ? "\ue000" : "\ue002") + n + "\ue001";
const words = (html: string) => htmlText(html).replace(/\s+/g, " ").trim();

const onlyLetters = (text: string) => text.replace(/[^\p{L}\p{N}]+/gu, " ");
/**
 * Leaves out the texts of footnotes, which stand below the scene. `notes` holds
 * the words of the original ones.
 */
function withoutNoteTexts(markdown: string, notes: string[]) {
  const known = notes.map((x) => " " + onlyLetters(x) + " ");
  let inside = false;
  return markdown
    .split("\n")
    .filter((line) => {
      if (/^ {0,3}\[\^\d{1,4}\]:/.test(line)) return !(inside = true);
      if (!line.trim()) return !(inside = false);
      // A long one goes on in the lines below it. Anything else there is a
      // paragraph of the scene that lacks its empty line.
      const part = " " + onlyLetters(line).trim() + " ";
      inside &&= /^\s/.test(line) || known.some((x) => x.includes(part));
      return !inside;
    })
    .join("\n");
}
/** A revised scene as HTML with the footnotes and pictures of the original. */
export function withOriginals(
  markdown: string,
  original: string,
  toHtml: (markdown: string) => string,
) {
  // The numbers in Markdown leave out notes without text.
  const notes = noteParts(original).filter((x) => words(noteInner(x.html))),
    pictures = pictureParts(original);
  if (!notes.length && !pictures.length) return toHtml(markdown);
  const used = new Set<number>();
  let text = withoutNoteTexts(
    markdown,
    notes.map((x) => words(noteInner(x.html))),
  ).replace(/\[\^(\d{1,4})\]/g, (_, number: string) => {
    const n = Number(number);
    if (!notes[n - 1] || used.has(n)) return "";
    used.add(n);
    return sign("note", n);
  });
  const shown = new Set<number>();
  text = text.replace(
    /!\[(?:\\.|[^\]\\\n]){0,2000}\]\(\/api\/media\/([A-Za-z0-9-]{8,64})\)/g,
    (_, id: string) => {
      const n = pictures.findIndex((x, i) => x.id === id && !shown.has(i));
      if (n < 0) return "";
      shown.add(n);
      return "\n\n" + sign("picture", n) + "\n\n";
    },
  );
  return (
    toHtml(text)
      // The caption stands below a picture as a paragraph of its own.
      .replace(
        /<p>\ue002(\d+)\ue001<\/p>(\s*<p>(?:(?!<\/p>)[^\ue000-\ue002])*<\/p>)?/g,
        (_, n: string, next = "") => {
          const { html } = pictures[Number(n)],
            caption = words(html);
          return html + (caption && words(next) === caption ? "" : next);
        },
      )
      .replace(/\ue002\d+\ue001/g, "")
      .replace(
        /\ue000(\d+)\ue001/g,
        (_, n: string) => notes[Number(n) - 1].html,
      )
  );
}
/** What is inside the span of a footnote. */
const noteInner = (html: string) =>
  html.slice(html.indexOf(">") + 1).replace(/<\/span>$/, "");

/**
 * Adds the footnotes and pictures that a revised passage lost: notes at the end
 * of its last line, pictures below it.
 */
export function withDropped(passage: string, before: string, kept: string) {
  const has = (list: { id: string }[]) => new Set(list.map((x) => x.id));
  const notes = has(noteParts(kept)),
    pictures = has(pictureParts(kept));
  const lost = noteParts(before)
    .filter((x) => !notes.has(x.id))
    .map((x) => x.html)
    .join("");
  const below = pictureParts(before)
    .filter((x) => !pictures.has(x.id))
    .map((x) => x.html)
    .join("");
  if (!lost) return passage + below;
  const ends = [...passage.matchAll(/<\/(?:p|h[1-6])>/g)];
  // Not into the caption of a picture, which has no paragraph.
  const at = ends.at(-1)?.index;
  return (
    (at === undefined
      ? passage + "<p>" + lost + "</p>"
      : passage.slice(0, at) + lost + passage.slice(at)) + below
  );
}
