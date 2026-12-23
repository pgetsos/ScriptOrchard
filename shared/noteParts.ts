import type { Project } from "./model.ts";
import { encodeText, htmlText, noteScan, scanHtml } from "./text.ts";

// Footnotes and pictures of a scene as pieces of its HTML, for tools that take
// a text apart and must not lose them.

export type Piece = {
  /** The id of a footnote, or of the file a picture shows. */
  id: string;
  /** Its place in the HTML, and all of it. */
  from: number;
  to: number;
  html: string;
};
/** The footnotes of a scene in reading order. */
export function noteParts(html: string): Piece[] {
  const found: Piece[] = [];
  if (!html.includes("data-footnote")) return found;
  const note = noteScan();
  let id = "",
    from = 0;
  const end = (to: number) => {
    found.push({ id, from, to, html: html.slice(from, to) });
    id = "";
  };
  scanHtml(
    html,
    () => {},
    (name, closing, source, at) => {
      note.see(name, closing, source);
      if (!id && note.id) {
        id = note.id;
        from = at;
      } else if (id && !note.id)
        // A block ends a note that nobody closed.
        end(name === "span" ? at + source.length : at);
    },
  );
  if (id) end(html.length);
  return found;
}
/** The pictures of a scene in reading order, with their captions. */
export function pictureParts(html: string): Piece[] {
  const found: Piece[] = [];
  if (!html.includes("<figure")) return found;
  let from = -1,
    id = "";
  scanHtml(
    html,
    () => {},
    (name, closing, source, at) => {
      if (name === "img" && from >= 0)
        id ||=
          /\ssrc="\/api\/media\/([A-Za-z0-9-]{8,64})"/.exec(source)?.[1] ?? "";
      if (name !== "figure") return;
      if (!closing) {
        from = at;
        id = "";
        return;
      }
      const to = at + source.length;
      if (from >= 0 && id)
        found.push({ id, from, to, html: html.slice(from, to) });
      from = -1;
    },
  );
  return found;
}
/** Replaces pieces of HTML, which come in reading order. */
export function replaceParts(
  html: string,
  parts: Piece[],
  change: (part: Piece) => string,
) {
  let out = "",
    last = 0;
  for (const part of parts) {
    out += html.slice(last, part.from) + change(part);
    last = part.to;
  }
  return parts.length ? out + html.slice(last) : html;
}
/**
 * The same HTML with an id of its own for every footnote. Text that is put
 * together from two versions can hold the same one twice.
 */
export function separateNotes(html: string) {
  const parts = noteParts(html),
    seen = new Set<string>();
  if (new Set(parts.map((x) => x.id)).size === parts.length) return html;
  return replaceParts(html, parts, (part) => {
    if (!seen.has(part.id)) {
      seen.add(part.id);
      return part.html;
    }
    return part.html.replace(part.id, crypto.randomUUID());
  });
}
/**
 * Gives an id of its own to every footnote that merging two versions put into
 * the project twice. The same versions always get the same ids, as two pages
 * can merge them at the same time. Scenes that need no change stay the same.
 */
export function uniqueNotes(acts: Project["acts"]): Project["acts"] {
  const ids = new Set<string>();
  let twice = false;
  for (const { chapters } of acts)
    for (const { scenes } of chapters)
      for (const { html, body } of scenes)
        for (const { id } of html ? noteParts(body) : []) {
          twice ||= ids.has(id);
          ids.add(id);
        }
  if (!twice) return acts;
  const seen = new Set<string>();
  const own = (part: Piece) => {
    if (!seen.has(part.id)) {
      seen.add(part.id);
      return part.html;
    }
    let n = 2;
    while (ids.has(part.id.slice(0, 56) + "-" + n)) n++;
    const id = part.id.slice(0, 56) + "-" + n;
    ids.add(id);
    return part.html.replace(part.id, id);
  };
  return acts.map((act) => ({
    ...act,
    chapters: act.chapters.map((chapter) => ({
      ...chapter,
      scenes: chapter.scenes.map((scene) => {
        const parts = scene.html ? noteParts(scene.body) : [];
        const body = replaceParts(scene.body, parts, own);
        return body === scene.body ? scene : { ...scene, body };
      }),
    })),
  }));
}
/** A passage as text, with what its footnotes and pictures say in brackets. */
export function wordsWithNotes(html: string) {
  const notes = replaceParts(html, noteParts(html), (part) => {
    const text = htmlText(part.html.slice(part.html.indexOf(">") + 1));
    return " [" + encodeText(text.trim()) + "]";
  });
  return htmlText(
    replaceParts(notes, pictureParts(notes), (part) => {
      const alt = /\salt="([^"]*)"/.exec(part.html)?.[1];
      return `<p>[Picture${alt ? ": " + alt : ""}]</p>` + part.html;
    }),
  );
}
