import type { Note } from "./comments.ts";
import type { Project, Scene } from "./schema.ts";

// The book as the reading page gets it: the text and nothing around it.

export type ReadingScene = Pick<Scene, "id" | "body" | "html"> & {
  /** The open comments, for people who may comment. */
  comments?: Note[];
};
export type ReadingChapter = {
  id: string;
  /** Its number in the whole book, also when only a part of it is sent. */
  n: number;
  title: string;
  /** Position and title of its act. */
  act: string;
  scenes: ReadingScene[];
};
export type Book = {
  title: string;
  author: string;
  language?: string;
  chapters: ReadingChapter[];
};

const parts = new WeakMap<Project, Map<string, Project>>();
/**
 * The part of a reader's copy that a link is for. Titles of scenes, the Codex
 * and the game stay behind: nobody asked for them, and titles of scenes often
 * tell what is going to happen.
 */
export function linkProject(copy: Project, chapters?: readonly string[]) {
  const key = JSON.stringify(chapters ?? null);
  let known = parts.get(copy);
  if (!known) parts.set(copy, (known = new Map()));
  const hit = known.get(key);
  if (hit) return hit;
  const { version, title, author, language } = copy;
  const project: Project = {
    version,
    title,
    author,
    ...(language ? { language } : {}),
    acts: copy.acts.flatMap((act) => {
      const chosen = act.chapters.filter(
        ({ id }) => !chapters || chapters.includes(id),
      );
      if (!chosen.length) return [];
      return [
        {
          id: act.id,
          title: act.title,
          chapters: chosen.map(({ id, title, scenes }) => ({
            id,
            title,
            scenes: scenes.map(({ id, body, html, comments }) => ({
              id,
              title: "",
              summary: "",
              body,
              html,
              ...(comments ? { comments } : {}),
            })),
          })),
        },
      ];
    }),
    entries: [],
    snippets: [],
    chats: [],
  };
  known.set(key, project);
  return project;
}

/** What is shown of `seen`, somebody's copy of the project `whole`. */
export function bookOf(whole: Project, seen: Project): Book {
  const numbers = new Map(
    whole.acts
      .flatMap((act) => act.chapters)
      .map((chapter, i) => [chapter.id, i + 1]),
  );
  const { title, author, language, acts } = seen;
  return {
    title,
    author,
    ...(language ? { language } : {}),
    chapters: acts.flatMap((act) =>
      act.chapters.map((chapter) => ({
        id: chapter.id,
        n: numbers.get(chapter.id) ?? 0,
        title: chapter.title,
        act: act.title,
        scenes: chapter.scenes.map(({ id, body, html, comments }) => ({
          id,
          body,
          html,
          ...(comments ? { comments } : {}),
        })),
      })),
    ),
  };
}
