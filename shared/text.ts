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
/**
 * Plain text of editor HTML. Block elements and line breaks become newlines;
 * inline formatting never splits a word.
 */
export function htmlText(html: string) {
  let text = "";
  scanHtml(
    html,
    (run) => (text += run),
    (name) => {
      if (blockTags.has(name)) text += "\n";
    },
  );
  return decodeEntities(text).replaceAll("\u00a0", " ");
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
const counts = bounded<string, number>(6000);
const lowered = bounded<string, string>(3000);

/** Plain text of a scene body, cached by body. */
export function sceneText(scene: Pick<Scene, "body" | "html">) {
  if (!scene.html) return scene.body;
  return texts.get(scene.body) ?? texts.set(scene.body, htmlText(scene.body));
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
/** Lower-cased scene text for case-insensitive filters, cached by body. */
export function lowerText(scene: Pick<Scene, "body" | "html">) {
  const text = sceneText(scene);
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
