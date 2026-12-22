import { blockTags, decodeEntities, scanHtml } from "./text.ts";
import { cue, type Cue } from "./script.ts";
export { cue, type Cue };

type Body = { html?: boolean; body: string; title?: string };
type Row = { text: string; closes: boolean };
/** Lines of a scene, and whether each one ends a paragraph. */
function rows(scene: Body): Row[] {
  if (!scene.html)
    return scene.body.split(/\r?\n/).map((text) => ({ text, closes: false }));
  const out: Row[] = [];
  let text = "";
  const line = (closes: boolean) => {
    const parts = decodeEntities(text).split(/\r?\n/);
    parts.forEach((part, i) =>
      out.push({ text: part, closes: closes && i === parts.length - 1 }),
    );
    text = "";
  };
  scanHtml(
    scene.body,
    (run) => (text += run),
    (name, closing) => {
      if (name === "br") line(false);
      else if (
        closing &&
        blockTags.has(name) &&
        /^(?:p|div|h\d|li)$/.test(name)
      )
        line(true);
    },
  );
  const rest = text.replace(/\n$/, "");
  text = rest;
  if (rest || !out.length) line(false);
  return out;
}
export const paragraphs = (scene: Body) => rows(scene).map((row) => row.text);

const lineCounts = new WeakMap<
  Body,
  { body: string; html?: boolean; title?: string; lines: number }
>();
function sceneLines(scene: Body) {
  const saved = lineCounts.get(scene);
  if (
    saved &&
    saved.body === scene.body &&
    saved.html === scene.html &&
    saved.title === scene.title
  )
    return saved.lines;
  let lines = 0,
    previous = "action" as Cue,
    speech = false,
    inside = false,
    opens: Cue | undefined;
  for (const { text, closes } of rows(scene)) {
    // A line break inside a speech goes on with the speech.
    previous =
      inside && speech && previous === "dialogue" && text.trim()
        ? "dialogue"
        : cue(text, previous);
    speech = previous !== "action" && previous !== "heading";
    if (text.trim()) opens ??= previous;
    lines +=
      Math.max(
        1,
        Math.ceil(text.length / (previous === "dialogue" ? 35 : 60)),
      ) + (previous === "heading" ? 1 : 0);
    // Paragraphs are printed with an empty line between them, except inside
    // a speech.
    if (closes && text.trim() && !/^(?:character|aside)$/.test(previous))
      lines++;
    inside = !closes;
  }
  // A scene that starts without a heading gets its title as one.
  if (scene.title?.trim() && opens && opens !== "heading") lines += 3;
  const { body, html, title } = scene;
  lineCounts.set(scene, { body, html, title, lines });
  return lines;
}
export function pageEstimate(scenes: Body[]) {
  return Math.max(
    1,
    Math.ceil(scenes.reduce((n, scene) => n + sceneLines(scene), 0) / 54),
  );
}
