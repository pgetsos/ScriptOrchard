import { decodeEntities, scanHtml } from "./text.ts";
type Body = { html?: boolean; body: string };
export function paragraphs(scene: Body) {
  if (!scene.html) return scene.body.split(/\r?\n/);
  let text = "";
  scanHtml(
    scene.body,
    (run) => (text += run),
    (name, closing) => {
      if (name === "br" || (closing && /^(p|div|h[1-6]|li)$/.test(name)))
        text += "\n";
    },
  );
  return decodeEntities(text.replace(/\n$/, "")).split(/\r?\n/);
}
export type Cue =
  "character" | "dialogue" | "aside" | "heading" | "action" | "transition";
export function cue(text: string, previous: Cue = "action"): Cue {
  const value = text.trim();
  if (!value) return "action";
  if (/^(?:INT\.?\/EXT|EXT\.?\/INT|INT|EXT|I\/E|EST)[. ]/i.test(value))
    return "heading";
  if (/(?: TO:|^FADE (?:IN:|OUT\.))$/i.test(value)) return "transition";
  if (/^\(.+\)$/.test(value)) return "aside";
  if (previous === "character" || previous === "aside") return "dialogue";
  if (
    value.length < 46 &&
    /\p{Lu}/u.test(value) &&
    !/[.!?:]$/.test(value) &&
    value.toUpperCase() === value
  )
    return "character";
  return "action";
}
const lineCounts = new WeakMap<
  Body,
  { body: string; html?: boolean; lines: number }
>();
function sceneLines(scene: Body) {
  const saved = lineCounts.get(scene);
  if (saved && saved.body === scene.body && saved.html === scene.html)
    return saved.lines;
  let lines = 0,
    previous: Cue = "action";
  for (const text of paragraphs(scene)) {
    previous = cue(text, previous);
    lines +=
      Math.max(
        1,
        Math.ceil(text.length / (previous === "dialogue" ? 35 : 60)),
      ) + (previous === "heading" ? 1 : 0);
  }
  lineCounts.set(scene, { body: scene.body, html: scene.html, lines });
  return lines;
}
export function pageEstimate(scenes: Body[]) {
  return Math.max(
    1,
    Math.ceil(scenes.reduce((n, scene) => n + sceneLines(scene), 0) / 55),
  );
}
