import type { Encoding } from "./encodings.ts";
import { blank, type Project } from "./model.ts";
import { actName, chapterName, sceneName } from "./scenes.ts";
import { sceneText, wordCount } from "./text.ts";

// What reading a file gives, and how it gets into a project. The server reads
// files, the import screen shows what they hold, and nothing is saved before
// the writer has said where it should go.

/** The files that can be read, as the import screen calls them. */
export const kinds = {
  word: "Word document",
  novelcrafter: "NovelCrafter export",
  fountain: "Fountain screenplay",
  finalDraft: "Final Draft script",
  markdown: "Markdown document",
  text: "Plain text",
  rtf: "Rich text document",
  chapters: "Text files, one for each chapter",
  scrivener: "Scrivener project",
  json: "Script Orchard project data",
  portable: "Portable project",
} as const;
export type Kind = keyof typeof kinds;

/** Several of something, in the words of the writer: one, and more. */
type Words = [one: string, many: string];
/** What a file can hold that a project has no place for. */
export const leftWords = {
  picture: ["1 picture", "{n} pictures"],
  equation: ["1 equation", "{n} equations"],
  object: [
    "1 chart, diagram or embedded file",
    "{n} charts, diagrams or embedded files",
  ],
  margin: ["1 page header or footer", "{n} page headers and footers"],
  deletion: [
    "1 suggested deletion, which was carried out",
    "{n} suggested deletions, which were carried out",
  ],
  revision: [
    "The colour of 1 revised passage",
    "The colours of {n} revised passages",
  ],
  tag: ["1 production tag", "{n} production tags"],
  note: ["1 repeated footnote", "{n} repeated footnotes"],
  field: ["1 unknown field", "{n} unknown fields"],
  link: [
    "1 link to another document of the project",
    "{n} links to other documents of the project",
  ],
  snapshot: [
    "1 earlier version of a document",
    "{n} earlier versions of documents",
  ],
  trash: ["1 document in the trash", "{n} documents in the trash"],
  folder: [
    "1 folder inside a chapter. Its documents are scenes of the chapter",
    "{n} folders inside chapters. Their documents are scenes of the chapters",
  ],
  broken: [
    "1 document that is damaged or missing",
    "{n} documents that are damaged or missing",
  ],
  file: ["1 file without text to import", "{n} files without text to import"],
} satisfies Record<string, Words>;
/** What has no place of its own, but is kept somewhere else. */
export const movedWords = {
  comment: ["1 comment on a scene", "{n} comments on scenes"],
  docNote: [
    "The notes or fields of 1 document, as a comment",
    "The notes or fields of {n} documents, as comments",
  ],
  research: [
    "1 document from outside the manuscript, as a snippet",
    "{n} documents from outside the manuscript, as snippets",
  ],
  excluded: [
    "1 document that Scrivener leaves out of the finished book, as a scene",
    "{n} documents that Scrivener leaves out of the finished book, as scenes",
  ],
  aside: [
    "1 passage that was switched off, as a snippet",
    "{n} passages that were switched off, as snippets",
  ],
  lineType: [
    "1 line of another type, as action",
    "{n} lines of other types, as action",
  ],
  part: [
    "1 other part of the file, as a snippet",
    "{n} other parts of the file, as snippets",
  ],
  loose: [
    "1 note that nothing in the text refers to, as a snippet",
    "{n} notes that nothing in the text refers to, as a snippet",
  ],
  damaged: ["1 damaged letter, shown as �", "{n} damaged letters, shown as �"],
  titlePage: [
    "Other lines of the title page, as a snippet",
    "Other lines of the title page, as snippets",
  ],
} satisfies Record<string, Words>;
export type Left = keyof typeof leftWords;
export type Moved = keyof typeof movedWords;
export type Counted<K extends string> = {
  key: K;
  n: number;
  /** Which ones, if they have names. At most `mostNames`. */
  names?: string[];
};
const mostNames = 8;

export const inWords = ([one, many]: readonly [string, string], n: number) =>
  n === 1 ? one : many.replace("{n}", n.toLocaleString("en"));

/** Counts things while a file is read. */
export type Tally<K extends string> = ReturnType<typeof tally<K>>;
export function tally<K extends string>() {
  const found = new Map<K, Counted<K>>();
  return {
    add(key: K, n = 1, name = "") {
      if (n < 1) return;
      const item = found.get(key) ?? { key, n: 0 };
      item.n += n;
      const names = (item.names ??= []),
        short = name.replace(/\s+/g, " ").trim().slice(0, 80);
      if (short && names.length < mostNames && !names.includes(short))
        names.push(short);
      found.set(key, item);
    },
    list: (): Counted<K>[] =>
      [...found.values()].map(({ key, n, names }) => ({
        key,
        n,
        ...(names?.length ? { names } : {}),
      })),
  };
}

/** What the largest headings of a document are. The next ones are below them. */
export const headingChoices = {
  acts: "Acts, with chapters below",
  chapters: "Chapters, with scenes below",
} as const;
export type HeadingChoice = keyof typeof headingChoices;
export const isHeadingChoice = (name: unknown): name is HeadingChoice =>
  typeof name === "string" && Object.hasOwn(headingChoices, name);

/** A picture of the file, as a portable project holds it. */
export type MediaFile = {
  id: string;
  title: string;
  mime: string;
  /** In base64. */
  data: string;
  checksum: string;
};

/** A project read from a file, with what became of the rest of it. */
export type Reading = {
  project: Project;
  left?: Counted<Left>[];
  moved?: Counted<Moved>[];
  /** How the headings were read, if they can be read in two ways. */
  headings?: HeadingChoice;
  /** The encoding that was assumed, if the file doesn't say. */
  encoding?: Encoding;
  media?: MediaFile[];
};
/** What the import screen shows. */
export type Found = {
  kind: Kind;
  project: Project;
  contents: Contents;
  left: Counted<Left>[];
  moved: Counted<Moved>[];
  /** Parts that only a newer version knows, by name. */
  lost: string[];
  media: MediaFile[];
} & Pick<Reading, "headings" | "encoding">;

export type Contents = {
  acts: {
    title: string;
    chapters: { title: string; scenes: number; words: number }[];
  }[];
  scenes: number;
  words: number;
  pictures: number;
  footnotes: number;
  /** The first words, to see that the letters are right. */
  start: string;
};
/** What a project holds, chapter by chapter. */
export function contentsOf(p: Pick<Project, "acts">): Contents {
  let scenes = 0,
    words = 0,
    pictures = 0,
    footnotes = 0,
    start = "";
  const acts = p.acts.map((a) => ({
    title: a.title,
    chapters: a.chapters.map((c) => {
      const n = c.scenes.reduce((sum, s) => sum + wordCount(s), 0);
      scenes += c.scenes.length;
      for (const { body, html } of c.scenes)
        if (html) {
          pictures += body.split("<figure").length - 1;
          footnotes += body.split(" data-footnote=").length - 1;
        }
      words += n;
      for (const s of n && !start ? c.scenes : [])
        start ||= sceneText(s).slice(0, 2000).replace(/\s+/g, " ").trim();
      return { title: c.title, scenes: c.scenes.length, words: n };
    }),
  }));
  return {
    acts,
    scenes,
    words,
    pictures,
    footnotes,
    start: start.slice(0, 160),
  };
}

const plain = (value: unknown) =>
  JSON.stringify(value, (key, part) =>
    key === "id" || key === "html" ? undefined : part,
  );
/** Whether there is only the empty scene that a project starts with. */
export const unwritten = ({ acts }: Pick<Project, "acts">) =>
  acts.length === 1 &&
  acts[0].chapters.length === 1 &&
  plain(acts) === plain(blank().acts);
/** Whether a file gave nothing except, perhaps, a title and a name. */
export const isEmpty = (p: Project) =>
  unwritten(p) &&
  plain({ ...p, title: "", author: "" }) === plain({ ...blank(), title: "" });

/**
 * Exports have to call an untitled chapter something, such as "Chapter 3".
 * On the way back in, such a name becomes an empty title again, so the number
 * still follows the order when chapters move.
 */
export function forgetNames(p: Project) {
  let n = 0;
  for (const [i, a] of p.acts.entries()) {
    if (a.title === actName({ title: "" }, i)) a.title = "";
    for (const c of a.chapters) {
      if (c.title === chapterName({ title: "" }, ++n)) c.title = "";
      for (const [k, s] of c.scenes.entries())
        if (s.title === sceneName({ title: "" }, k)) s.title = "";
    }
  }
  return p;
}
