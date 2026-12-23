// The text of a scene as programs read it and send it. Each of these takes a
// time in proportion to the text. For a long text that is still too much
// between the requests of everybody else, so a worker does it.
import { toHtml } from "../shared/doc.ts";
import { fromMarkdown } from "../shared/fromMarkdown.ts";
import type { Scene } from "../shared/model.ts";
import { sceneBlocks } from "../shared/scenes.ts";
import { encodeText, sceneText } from "../shared/text.ts";
import { toMarkdown } from "../shared/toMarkdown.ts";

type Body = Pick<Scene, "body" | "html">;
const given = {
  html: (scene: Body) => (scene.html ? scene.body : toHtml(sceneBlocks(scene))),
  markdown: (scene: Body) => toMarkdown(sceneBlocks(scene)),
  text: (scene: Body) => sceneText(scene).trim(),
};
export type TextFormat = keyof typeof given;
export const isFormat = (value: unknown): value is TextFormat =>
  typeof value === "string" && Object.hasOwn(given, value);
/** Each line of plain text becomes a paragraph. */
const paragraphs = (text: string) =>
  text
    .split(/\r\n?|\n/)
    .filter((line) => line.trim())
    .map((line) => `<p>${encodeText(line)}</p>`)
    .join("");
const taken: Record<TextFormat, (text: string) => string> = {
  html: (text) => text,
  markdown: (text) => toHtml(fromMarkdown(text)),
  text: paragraphs,
};

/** A scene for a program, or the text of a program for a scene. */
export type Conversion =
  { scene: Body; to: TextFormat } | { text: string; from: TextFormat };
export const convert = (work: Conversion) =>
  "to" in work ? given[work.to](work.scene) : taken[work.from](work.text);

/** Characters of Markdown, about 8,000 words, that take a few hundredths of a second. */
const short = 50_000;
export const isLong = (work: Conversion) =>
  "to" in work
    ? !work.scene.html && work.to !== "text" && work.scene.body.length > short
    : work.from === "markdown" && work.text.length > short;
