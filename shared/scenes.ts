import type { Act, Chapter, Project, Scene } from "./model.ts";
import { cleanText, fromHtml, type Block } from "./doc.ts";
import { fromMarkdown } from "./fromMarkdown.ts";
import {
  blockElements,
  isScript,
  scriptBlocks,
  scriptElements,
  type Element,
} from "./script.ts";

type Body = Pick<Scene, "body" | "html">;

// A mark such as "!BANG" at the start of an editor paragraph.
const marked = /<p[^<>]{0,200}>(?:<[^<>]{1,40}>)?[!@.~>]|<p[^<>]{0,200}>&gt;/;
/** A scene as blocks for prose formats. */
export function sceneBlocks(scene: Body): Block[] {
  if (!scene.html)
    return isScript(scene.body)
      ? scriptBlocks(scriptElements(scene.body), false)
      : fromMarkdown(scene.body);
  const blocks = fromHtml(scene.body);
  if (!marked.test(scene.body)) return blocks;
  const elements = blockElements(blocks);
  return elements.some((e) => e.kind === "character" || e.kind === "heading")
    ? scriptBlocks(elements, false)
    : blocks;
}
/** A scene as screenplay elements. */
export function sceneElements(scene: Body): Element[] {
  if (!scene.html && isScript(scene.body)) return scriptElements(scene.body);
  return blockElements(
    scene.html
      ? fromHtml(scene.body, { exact: true })
      : fromMarkdown(scene.body),
  );
}

// One place decides what an act, chapter or scene without a title is called,
// so a chapter has the same number in every format.

const label = (title: string) => cleanText(title).replace(/\s+/g, " ").trim();
export const actName = (act: Pick<Act, "title">, index: number) =>
  label(act.title) || "Act " + (index + 1);
/** `n` counts chapters through the whole manuscript, as outline() does. */
export const chapterName = (chapter: Pick<Chapter, "title">, n: number) =>
  label(chapter.title) || "Chapter " + n;
export const sceneName = (scene: Pick<Scene, "title">, index: number) =>
  label(scene.title) || "Scene " + (index + 1);

export type BookChapter = {
  chapter: Chapter;
  /** Position in the whole manuscript, from 1. */
  n: number;
  name: string;
};
export type BookAct = {
  act: Act;
  /** Absent for a single act without a title, which is not shown. */
  name?: string;
  chapters: BookChapter[];
};
/** Names for acts and chapters without a title, given their number. */
export type Numbered = {
  act: (n: number) => string;
  chapter: (n: number) => string;
};
/**
 * Acts and chapters with the names readers see. Finished books pass names in
 * the language of the manuscript.
 */
export function structure(
  p: Pick<Project, "acts">,
  numbered?: Numbered,
): BookAct[] {
  let n = 0;
  return p.acts.map((act, i) => ({
    act,
    ...(p.acts.length > 1 || label(act.title)
      ? {
          name: label(act.title) || numbered?.act(i + 1) || actName(act, i),
        }
      : {}),
    chapters: act.chapters.map((chapter) => ({
      chapter,
      n: ++n,
      name:
        label(chapter.title) || numbered?.chapter(n) || chapterName(chapter, n),
    })),
  }));
}
export const bookTitle = (p: Pick<Project, "title">) =>
  label(p.title) || "Untitled";
