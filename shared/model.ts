import type { Project, Entry, Act, Chapter, Scene } from "./schema.ts";
export type * from "./schema.ts";
export function id(): string {
  if (crypto.randomUUID) return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  return Array.from(
    bytes,
    (b, i) =>
      ([4, 6, 8, 10].includes(i) ? "-" : "") + b.toString(16).padStart(2, "0"),
  ).join("");
}
export const newScene = (): Scene => ({
  id: id(),
  title: "",
  body: "",
  summary: "",
  html: false,
});
export const newChapter = (): Chapter => ({
  id: id(),
  title: "",
  scenes: [newScene()],
});
export const newAct = (): Act => ({
  id: id(),
  title: "",
  chapters: [newChapter()],
});
export const blank = (): Project => ({
  version: 1,
  title: "Untitled project",
  author: "",
  acts: [newAct()],
  entries: [],
  snippets: [],
  chats: [],
});
const contents = (p: Project) =>
  JSON.stringify(p, (key, value) => (key === "id" ? undefined : value));
/**
 * A new workspace needs one project to open, so the server creates a blank
 * one. Until someone writes in it or names it, it is not presented as theirs.
 */
export const untouched = (book: string, p: Project) =>
  book === "main" &&
  p.title === "Untitled project" &&
  contents(p) === contents(blank());
export function outline(p: Pick<Project, "acts">) {
  let number = 0;
  return p.acts.flatMap((act, ai) =>
    act.chapters.flatMap((chapter, ci) => {
      const n = ++number;
      return chapter.scenes.map((scene, si) => ({
        act,
        ai,
        chapter,
        ci,
        n,
        scene,
        si,
      }));
    }),
  );
}
export type Position = ReturnType<typeof outline>[number];
export function mentions(entry: Entry, body: string) {
  return [entry.title, ...entry.aliases].some(
    (s) =>
      s.trim() &&
      new RegExp(
        "(?<![\\p{L}\\p{N}])" +
          s.replace(/[.*+?^\x24{}()|[\]\\]/g, "\\$&") +
          "(?![\\p{L}\\p{N}])",
        "iu",
      ).test(body),
  );
}
