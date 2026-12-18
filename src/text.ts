import type { Scene } from "../server/model.ts";

// One place that turns scene bodies into plain text and counts words, so the
// editor, Board, Review, Corkboard and pacing views agree. Results are cached
// by body string: unchanged scenes cost a map lookup after every edit.

const named: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: "\u00a0",
  ndash: "\u2013",
  mdash: "\u2014",
  hellip: "\u2026",
  lsquo: "\u2018",
  rsquo: "\u2019",
  ldquo: "\u201c",
  rdquo: "\u201d",
  shy: "\u00ad",
};
export function decodeEntities(text: string) {
  if (!text.includes("&")) return text;
  return text.replace(
    /&(#x[0-9a-f]+|#\d+|[a-z]+\d*);/gi,
    (whole, key: string) => {
      if (key[0] !== "#") return named[key.toLowerCase()] ?? whole;
      const code =
        key[1] === "x" || key[1] === "X"
          ? parseInt(key.slice(2), 16)
          : parseInt(key.slice(1), 10);
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
    },
  );
}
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
const tag =
  /<!--[\s\S]*?-->|<(\/?)([a-zA-Z][a-zA-Z0-9]*)(?:[^>"']|"[^"]*"|'[^']*')*>/g;
/**
 * Plain text of editor HTML. Block elements and line breaks become newlines;
 * inline formatting never splits a word.
 */
export function htmlText(html: string) {
  const text = html
    .replace(/<(script|style)\b[\s\S]*?<\/\1\s*>/gi, "")
    .replace(tag, (_whole, _close, name?: string) =>
      name && blockTags.has(name.toLowerCase()) ? "\n" : "",
    );
  return decodeEntities(text).replaceAll("\u00a0", " ");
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
export function countWords(text: string) {
  let n = 0;
  for (const _ of text.matchAll(/\S+/g)) n++;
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
