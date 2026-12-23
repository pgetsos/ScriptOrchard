import type { Scene } from "./model.ts";

// One place that turns scene bodies into plain text and counts words, so the
// server, editor, Board, Review, Corkboard and pacing views agree. Results are cached
// by body string: unchanged scenes cost a map lookup after every edit.

import { decodeEntities } from "./entities.ts";
export { decodeEntities };
/** Escape text for an HTML text node. */
export const encodeText = (text: string) =>
  text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll("\u00a0", "&nbsp;");

export const blockTags = new Set([
  "p",
  "div",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "li",
  "ul",
  "ol",
  "blockquote",
  "pre",
  "hr",
  "br",
  "table",
  "thead",
  "tbody",
  "tfoot",
  "tr",
  "td",
  "th",
  "section",
  "article",
  "header",
  "footer",
  "figure",
  "figcaption",
  "dl",
  "dt",
  "dd",
]);
/**
 * Walk HTML once, passing text runs and tag names to the callback. The input
 * can be hostile, so nothing here looks at the same characters repeatedly: a
 * scene of a hundred thousand "<" signs takes the same time as ordinary prose.
 * Both callbacks also get the position in the input. Comments, scripts and
 * styles are left out.
 */
export function scanHtml(
  html: string,
  onText: (text: string, at: number) => void,
  onTag: (name: string, closing: boolean, source: string, at: number) => void,
) {
  let at = 0,
    from = 0,
    quotes = true,
    lower: string | undefined;
  const missing = new Set<string>();
  const last = html.lastIndexOf(">");
  const flush = (to: number) => {
    if (to > from) onText(html.slice(from, to), from);
  };
  while (at < html.length) {
    const open = html.indexOf("<", at);
    if (open < 0 || open >= last) break;
    if (html.startsWith("<!--", open)) {
      const end = missing.has("--") ? -1 : html.indexOf("-->", open + 4);
      if (end < 0) missing.add("--");
      else {
        flush(open);
        at = from = end + 3;
        continue;
      }
    }
    const closing = html[open + 1] === "/";
    let i = open + (closing ? 2 : 1);
    const start = i;
    while (i < html.length && /[a-zA-Z0-9]/.test(html[i])) i++;
    const name = html.slice(start, i).toLowerCase();
    if (!/^[a-z]/.test(name)) {
      at = open + 1;
      continue;
    }
    let quote = "";
    if (quotes) {
      for (; i < html.length; i++) {
        const c = html[i];
        if (quote) {
          if (c === quote) quote = "";
        } else if (c === '"' || c === "'") quote = c;
        else if (c === ">") break;
      }
      // An attribute that never closes: from here on, the next ">" ends a tag.
      if (i >= html.length) quotes = false;
    }
    if (!quotes) i = html.indexOf(">", start);
    if (i < 0) break;
    flush(open);
    at = from = i + 1;
    if (!closing && (name === "script" || name === "style")) {
      const mark = "</" + name;
      lower ??= html.toLowerCase();
      const end = missing.has(mark) ? -1 : lower.indexOf(mark, at);
      if (end < 0) missing.add(mark);
      else {
        const close = html.indexOf(">", end);
        at = from = close < 0 ? html.length : close + 1;
      }
      continue;
    }
    onTag(name, closing, html.slice(open, i + 1), open);
  }
  flush(html.length);
}
type Attributes = Map<string, string>;
const none: Attributes = new Map();
/** The attributes of a tag as written. The first of a repeated name counts. */
export function tagAttributes(source: string): Attributes {
  if (!/\s/.test(source)) return none;
  const found: Attributes = new Map();
  const inner = source.slice(source.search(/\s/), -1).slice(0, 20000);
  for (const m of inner.matchAll(
    /([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g,
  )) {
    const name = m[1].toLowerCase();
    if (!found.has(name))
      found.set(name, decodeEntities(m[2] ?? m[3] ?? m[4] ?? ""));
  }
  return found;
}

/** The id of a footnote. It is unique in a project. */
export const noteId = /^[A-Za-z0-9-]{8,64}$/;
/**
 * Follows the footnotes of a scene through its tags. A note stands where its
 * number appears: <span data-footnote="ID">Its text.</span>. It ends with its
 * span, or before the next block, so that a note nobody closed can't take the
 * rest of a scene with it. A note inside a note is part of the outer one.
 */
export function noteScan() {
  return {
    /** The note that is open, or "". */
    id: "",
    /** Spans that are open, the one of the note included. */
    depth: 0,
    /** Reads a tag. Returns how many open spans a block has cut off. */
    see(name: string, closing: boolean, source: string) {
      if (!this.id) {
        if (name === "span" && !closing && source.includes("data-footnote")) {
          const id = tagAttributes(source).get("data-footnote") ?? "";
          if (noteId.test(id)) Object.assign(this, { id, depth: 1 });
        }
        return 0;
      }
      if (name === "span") this.depth += closing ? -1 : 1;
      else if (name !== "br" && blockTags.has(name)) {
        const cut = this.depth;
        Object.assign(this, { id: "", depth: 0 });
        return cut;
      }
      if (!this.depth) this.id = "";
      return 0;
    },
  };
}
const plain = (text: string) => decodeEntities(text).replaceAll("\u00a0", " ");
/**
 * Plain text of editor HTML. Block elements and line breaks become newlines;
 * inline formatting never splits a word. Footnotes are left out, so that the
 * sentence around one stays whole. `htmlNotes` has their text.
 */
export function htmlText(html: string) {
  let text = "";
  const note = noteScan();
  scanHtml(
    html,
    (run) => {
      if (!note.id) text += run;
    },
    (name, closing, source) => {
      note.see(name, closing, source);
      if (!note.id && blockTags.has(name)) text += "\n";
    },
  );
  return plain(text);
}
export type SceneNote = { id: string; text: string };
/** The footnotes of editor HTML in reading order, as plain text. */
export function htmlNotes(html: string): SceneNote[] {
  const found: SceneNote[] = [];
  if (!html.includes("data-footnote")) return found;
  const note = noteScan();
  let text = "";
  const done = (id: string) => {
    found.push({ id, text: plain(text).trim() });
    text = "";
  };
  scanHtml(
    html,
    (run) => {
      if (note.id) text += run;
    },
    (name, closing, source) => {
      const { id } = note;
      note.see(name, closing, source);
      if (id && !note.id) done(id);
      else if (id && name === "br") text += "\n";
    },
  );
  if (note.id) done(note.id);
  return found;
}
/** Remove tags without adding line breaks. */
export function stripTags(html: string, gap = "") {
  let text = "";
  scanHtml(
    html,
    (run) => (text += run),
    () => (text += gap),
  );
  return text;
}

function bounded<K, V>(limit: number) {
  const map = new Map<K, V>();
  return {
    get: (key: K) => map.get(key),
    set(key: K, value: V) {
      if (map.size >= limit) map.delete(map.keys().next().value as K);
      map.set(key, value);
      return value;
    },
  };
}
const texts = bounded<string, string>(3000);
const notes = bounded<string, SceneNote[]>(1000);
const counts = bounded<string, number>(6000);
const lowered = bounded<string, string>(3000);

/** Plain text of a scene body, cached by body. */
export function sceneText(scene: Pick<Scene, "body" | "html">) {
  if (!scene.html) return scene.body;
  return texts.get(scene.body) ?? texts.set(scene.body, htmlText(scene.body));
}
/**
 * The footnotes of a scene, for whatever has to know every word a writer
 * wrote: search, names and proofreading. Counts and excerpts leave them out.
 */
export function sceneNotes(scene: Pick<Scene, "body" | "html">) {
  if (!scene.html || !scene.body.includes("data-footnote")) return [];
  return notes.get(scene.body) ?? notes.set(scene.body, htmlNotes(scene.body));
}
/** The text of a scene with its footnotes below it, for names and searches. */
export function everyWord(scene: Pick<Scene, "body" | "html">) {
  const list = sceneNotes(scene);
  return list.length
    ? [sceneText(scene), ...list.map((x) => x.text)].join("\n")
    : sceneText(scene);
}
// These scripts are written without spaces between words.
const unspaced =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;
let segmenter: Intl.Segmenter | undefined;
export function countWords(text: string) {
  let n = 0;
  const segmented = unspaced.test(text);
  for (const [word] of text.matchAll(/\S+/g)) {
    if (!segmented || !unspaced.test(word)) {
      n++;
      continue;
    }
    segmenter ??= new Intl.Segmenter(undefined, { granularity: "word" });
    // Segment long runs in pieces so one unbroken paragraph stays quick.
    for (let i = 0; i < word.length; i += 2000)
      for (const part of segmenter.segment(word.slice(i, i + 2000)))
        if (part.isWordLike) n++;
  }
  return n;
}
/** Words in a scene, cached by its plain text. */
export function wordCount(scene: Pick<Scene, "body" | "html">) {
  const text = sceneText(scene);
  return counts.get(text) ?? counts.set(text, countWords(text));
}
/** All words of a scene in lower case for filters, cached by body. */
export function lowerText(scene: Pick<Scene, "body" | "html">) {
  const text = everyWord(scene);
  return lowered.get(text) ?? lowered.set(text, text.toLowerCase());
}
export function manuscriptWords(
  scenes: Iterable<Pick<Scene, "body" | "html">>,
) {
  let n = 0;
  for (const scene of scenes) n += wordCount(scene);
  return n;
}
/** A short single-line preview of a scene for cards. */
export const excerpt = (scene: Pick<Scene, "body" | "html">, length = 136) =>
  sceneText(scene).replace(/\s+/g, " ").trim().slice(0, length);
