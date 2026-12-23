import type { Act, Chapter, Project, Scene } from "./model.ts";
import { append, cleanText, fromHtml, type Block } from "./doc.ts";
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
  if (
    !blockElements(blocks).some(
      (e) => e.kind === "character" || e.kind === "heading",
    )
  )
    return blocks;
  // A script has no pictures of its own, so they stay between its parts.
  const out: Block[] = [];
  let part: Block[] = [];
  const flush = () => {
    append(out, scriptBlocks(blockElements(part), false));
    part = [];
  };
  for (const block of blocks)
    if (block.type === "image") {
      flush();
      out.push(block);
    } else part.push(block);
  flush();
  return out;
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

/** A title in one line, or nothing. */
export const titleOf = ({ title }: { title: string }) =>
  cleanText(title).replace(/\s+/g, " ").trim();
export const actName = (act: Pick<Act, "title">, index: number) =>
  titleOf(act) || "Act " + (index + 1);
/** `n` counts chapters through the whole manuscript, as outline() does. */
export const chapterName = (chapter: Pick<Chapter, "title">, n: number) =>
  titleOf(chapter) || "Chapter " + n;
export const sceneName = (scene: Pick<Scene, "title">, index: number) =>
  titleOf(scene) || "Scene " + (index + 1);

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
    ...(p.acts.length > 1 || titleOf(act)
      ? {
          name: titleOf(act) || numbered?.act(i + 1) || actName(act, i),
        }
      : {}),
    chapters: act.chapters.map((chapter) => ({
      chapter,
      n: ++n,
      name: titleOf(chapter) || numbered?.chapter(n) || chapterName(chapter, n),
    })),
  }));
}
export const bookTitle = (p: Pick<Project, "title">) =>
  titleOf(p) || "Untitled";
