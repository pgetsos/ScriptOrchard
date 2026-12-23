import { createHash } from "node:crypto";
import type { Project, Publishing, Scene } from "../../shared/model.ts";
import {
  cleanText,
  inlineText,
  isNote,
  isRun,
  pictureId,
  type Block,
  type Image,
  type Inline,
} from "../../shared/doc.ts";
import type { ExportOptions } from "../../shared/exports.ts";
import {
  bookTitle,
  sceneBlocks,
  structure,
  type BookAct,
  type BookChapter,
} from "../../shared/scenes.ts";
import { isHeading } from "../../shared/script.ts";
import { sceneNotes, wordCount } from "../../shared/text.ts";
import { bookLanguage, capitals, isRtl, wordsIn } from "./language.ts";
import { readPicture, shows, type Picture, type Reason } from "./pictures.ts";

// Everything a format needs to know about the book it writes, prepared once.

/** What the project itself doesn't hold. */
export type Extra = {
  /** A UUID that stays the same for each export of this project. */
  id?: string;
  /** When the exported revision was saved. */
  date?: Date;
  cover?: { data: Uint8Array };
  /** Pictures of the scenes by media id, or why one was not even read. */
  pictures?: ReadonlyMap<string, Uint8Array | Reason>;
};
export type Manuscript = Pick<
  Project,
  "title" | "author" | "language" | "publishing" | "acts"
> & {
  /** Ids of chapters that are counted but not printed. */
  skipped?: readonly string[];
};
/**
 * The part of a project that is printed, and nothing else. `chosen` holds the
 * scenes to print, and chapters without scenes. Without it all of them are.
 */
export const manuscriptOf = (
  { title, author, language, publishing, acts }: Project,
  { comments }: ExportOptions,
  chosen?: ReadonlySet<string>,
): Manuscript => ({
  title,
  author,
  ...(language ? { language } : {}),
  // The cover is a file of its own.
  publishing: { ...publishing, cover: undefined, presets: undefined },
  ...(chosen
    ? {
        skipped: acts
          .flatMap((act) => act.chapters)
          .filter(
            ({ id, scenes }) =>
              !chosen.has(id) && !scenes.some((scene) => chosen.has(scene.id)),
          )
          .map(({ id }) => id),
      }
    : {}),
  acts: acts.map((act) => ({
    id: act.id,
    title: act.title,
    chapters: act.chapters.map((chapter) => ({
      id: chapter.id,
      title: chapter.title,
      scenes: (chosen
        ? chapter.scenes.filter(({ id }) => chosen.has(id))
        : chapter.scenes
      ).map((scene) => ({
        id: scene.id,
        title: scene.title,
        body: scene.body,
        html: scene.html,
        summary: "",
        ...(comments && scene.comments ? { comments: scene.comments } : {}),
      })),
    })),
  })),
});

/** Pages with a text of their own, which the project holds. */
export type TextPage =
  | "copyright"
  | "dedication"
  | "epigraph"
  | "acknowledgements"
  | "about"
  | "alsoBy";
export type Edition = {
  title: string;
  /** Empty when the project names nobody. */
  author: string;
  language: string;
  rtl: boolean;
  words: ReturnType<typeof wordsIn>;
  acts: BookAct[];
  /** Some chapters are left out. */
  partial: boolean;
  /** The lines of each page around the story. Empty for one that is left out. */
  pages: Record<TextPage, string[]>;
  publishing: Publishing;
  options: ExportOptions;
  id: string;
  date: Date;
  cover?: Picture;
  /** Why the cover can't be used. */
  problem?: string;
  /** The picture an image stands for, if this file can show it. */
  picture: (image: Image) => Picture | undefined;
  /** Images that can't be shown, by address, with the reason. */
  leftOut: Map<string, Reason>;
};

/** The lines of a field, without empty ones at the ends. */
export const lines = (text = "") => {
  const list = cleanText(text)
    .split(/\r?\n/)
    .map((line) => line.trim());
  while (list.length && !list[0]) list.shift();
  while (list.length && !list.at(-1)) list.pop();
  return list;
};
/** Links as strict readers accept them. Addresses they refuse become text. */
export const webLinks = (inline: Inline[]): Inline[] =>
  inline.map((part) => {
    if (isNote(part)) return { ...part, note: webLinks(part.note) };
    if (!isRun(part) || !part.link) return part;
    const { link, ...rest } = part;
    const url = URL.parse(link);
    return url && !url.host.includes("[")
      ? {
          ...rest,
          link: url.href.replace(
            /[^\w\-.~:/?#@!$&'()*+,;=%]|%(?![\da-f]{2})/gi,
            encodeURIComponent,
          ),
        }
      : rest;
  });

/** A cover every reader can show, or a sentence that says what is wrong. */
function readableCover(file?: Extra["cover"]): {
  cover?: Picture;
  problem?: string;
} {
  if (!file) return {};
  const cover = readPicture("cover", file.data);
  if (cover === "large")
    return {
      problem: "The cover is larger than 50 megapixels, so it was left out.",
    };
  // Shops and older readers refuse other kinds of covers.
  if (typeof cover === "object" && /^(?:png|jpeg)$/.test(cover.kind))
    return { cover };
  return /^(?:89504e470d0a1a0a|ffd8ff)/.test(
    Buffer.from(file.data.subarray(0, 8)).toString("hex"),
  )
    ? { problem: "The cover is damaged, so it was left out." }
    : {
        problem: "The cover is not a PNG or JPEG picture, so it was left out.",
      };
}
/** Looks at each picture once, when the first image needs it. */
function gallery({ format }: ExportOptions, files: Extra["pictures"]) {
  const seen = new Map<string, Picture | undefined>(),
    leftOut = new Map<string, Reason>();
  const picture = ({ src }: Image) => {
    if (seen.has(src)) return seen.get(src);
    const id = pictureId(src) ?? "",
      file = files?.get(id) ?? "missing";
    let found = typeof file === "string" ? file : readPicture(id, file);
    if (typeof found === "object" && !shows[format].includes(found.kind))
      found = "kind";
    if (typeof found === "string") leftOut.set(src, found);
    const good = typeof found === "object" ? found : undefined;
    seen.set(src, good);
    return good;
  };
  return { picture, leftOut };
}

/** An identifier for a project that has none, from the id of its first act. */
function derivedId(p: Manuscript) {
  const hex = createHash("sha256").update(p.acts[0].id).digest("hex");
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    "8" + hex.slice(13, 16),
    "8" + hex.slice(17, 20),
    hex.slice(20, 32),
  ].join("-");
}

/** Zip files know the years from 1980 to 2099 only. */
function usableDate(date = new Date()) {
  const year = date.getUTCFullYear();
  if (year > 1980 && year < 2099) return date;
  return new Date(year > 1980 ? "2098-12-31" : "1981-01-01");
}

export function edition(
  p: Manuscript,
  options: ExportOptions,
  extra: Extra = {},
): Edition {
  const language = bookLanguage(p),
    words = wordsIn(language),
    publishing = p.publishing ?? {};
  const { id, date } = extra;
  const { cover, problem } = readableCover(
    options.cover ? extra.cover : undefined,
  );
  const isbn = publishing.isbn?.trim();
  const skipped = new Set(p.skipped);
  const page = (name: TextPage) =>
    options[name] || options.format === "screenplay"
      ? lines(publishing[name])
      : [];
  return {
    title: bookTitle(p),
    author: cleanText(p.author).replace(/\s+/g, " ").trim(),
    language,
    rtl: isRtl(language),
    words,
    // Chapters keep their number when others are left out.
    acts: structure(p, words)
      .map((act) => ({
        ...act,
        chapters: act.chapters.filter((x) => !skipped.has(x.chapter.id)),
      }))
      .filter((act) => act.chapters.length || !skipped.size),
    partial: skipped.size > 0,
    pages: {
      copyright: [
        ...page("copyright"),
        ...(isbn && options.copyright ? ["ISBN " + cleanText(isbn)] : []),
      ],
      dedication: page("dedication"),
      epigraph: page("epigraph"),
      acknowledgements: page("acknowledgements"),
      about: page("about"),
      alsoBy: page("alsoBy"),
    },
    publishing,
    options,
    id: id ?? derivedId(p),
    date: usableDate(date),
    ...(cover ? { cover } : {}),
    ...(problem ? { problem } : {}),
    ...gallery(options, extra.pictures),
  };
}

/** The names of the pages after the story that have a text, and their lines. */
export const afterStory = ({ pages, words, author }: Edition) =>
  [
    {
      id: "acknowledgements",
      name: words.acknowledgements,
      text: pages.acknowledgements,
    },
    { id: "about", name: words.about, text: pages.about },
    { id: "alsoBy", name: words.alsoBy(author), text: pages.alsoBy },
  ].filter(({ text }) => text.length);

/** The name of a chapter as its heading shows it. */
export function chapterHead(
  { chapter, name, n }: BookChapter,
  { options: { heading }, words, language }: Edition,
) {
  if (heading === "capitals") return { name: capitals(name, language) };
  // One without a title is called by its number already.
  return heading === "numbered" && chapter.title.trim()
    ? { number: words.chapter(n), name }
    : { name };
}
const signs = {
  asterism: "⁂",
  stars: "* * *",
  hash: "#",
  line: "line",
  space: "space",
} as const;
/** What stands between two scenes: a sign, "line" for a rule, or "space". */
export const sceneMark = ({ options: { mark, style } }: Edition) =>
  mark === "standard" ? (style === "manuscript" ? "#" : "⁂") : signs[mark];

// What agents and publishers ask for on the first page of a manuscript.

/** Who to write to. */
export function contactLines({ publishing, author }: Edition) {
  const contact = lines(publishing.contact);
  return contact.length ? contact : [author];
}
/** How long the book is, or "" when nothing is written yet. */
export function roundedLength({ acts, words }: Edition) {
  const count = acts
    .flatMap((act) => act.chapters)
    .flatMap(({ chapter }) => chapter.scenes)
    .reduce((sum, scene) => sum + wordCount(scene), 0);
  if (!count) return "";
  const step = count < 1000 ? 10 : count < 17_500 ? 100 : 1000;
  return words.words(Math.max(step, Math.round(count / step) * step));
}
/** "Oneill / TIDES / ", which stands before the number of each page. */
export function manuscriptHeader({ title, author, language }: Edition) {
  const short =
    Array.from(title).length > 40
      ? title.slice(0, 40).replace(/\s+\S*$/, "")
      : title;
  return (
    [author.split(" ").at(-1), capitals(short, language)]
      .filter(Boolean)
      .join(" / ") + " / "
  );
}
/** A story of one chapter without a name, which starts below its title. */
export const single = ({ acts, partial }: Edition) =>
  !partial &&
  acts.length === 1 &&
  !acts[0].name &&
  acts[0].chapters.length === 1 &&
  !acts[0].chapters[0].chapter.title.trim();

/** An image that can't be shown, as the words that stand for it. */
export function described({ alt, align, caption }: Image): Block[] {
  const text = cleanText(alt ?? "")
    .replace(/\s+/g, " ")
    .trim();
  const line = (inline: Inline[]): Block => ({
    type: "paragraph",
    inline,
    align: align ?? "center",
  });
  return [
    ...(text ? [line([{ text: "[" + text + "]", italic: true }])] : []),
    ...(caption && inlineText(caption).trim() ? [line(caption)] : []),
  ];
}
/** The scenes of a chapter that have something to print. */
export function printed(
  { chapter }: BookChapter,
  { options, picture }: Edition,
): { title: string; blocks: Block[]; scene: Scene }[] {
  let n = 0;
  // Notes are counted through the chapter. One without words is not printed.
  const line = (inline: Inline[]): Inline[] =>
    inline.some(isNote)
      ? inline.flatMap((part): Inline[] =>
          !isNote(part)
            ? [part]
            : inlineText(part.note).trim()
              ? [{ ...part, n: ++n }]
              : [],
        )
      : inline;
  const ready = (list: Block[]): Block[] =>
    list.flatMap((b): Block[] => {
      switch (b.type) {
        case "paragraph":
        case "heading":
          return [{ ...b, inline: line(b.inline) }];
        case "list":
          return [{ ...b, items: b.items.map(ready) }];
        case "quote":
          return [{ ...b, blocks: ready(b.blocks) }];
        case "table":
          return [
            {
              ...b,
              rows: b.rows.map((row) =>
                row.map((cell) => ({ ...cell, blocks: ready(cell.blocks) })),
              ),
            },
          ];
        case "image": {
          const caption = b.caption && line(b.caption);
          const image = { ...b, ...(caption ? { caption } : {}) };
          return picture(b) ? [image] : described(image);
        }
        default:
          return [b];
      }
    });
  return chapter.scenes
    .map((scene) => {
      const title = cleanText(scene.title).replace(/\s+/g, " ").trim();
      return {
        // "INT. HOUSE - NIGHT" is part of the text, however it is stored.
        title: options.titles || isHeading(title) ? title : "",
        blocks: ready(sceneBlocks(scene)),
        scene,
      };
    })
    .filter(({ title, blocks }) => title || blocks.length);
}

/** What a screenplay has no place for, as sentences for the writer. */
export function notInScripts({ acts }: Edition) {
  const scenes = acts
    .flatMap((act) => act.chapters)
    .flatMap(({ chapter }) => chapter.scenes);
  return [
    scenes.some((scene) => sceneNotes(scene).length) &&
      "Footnotes are not part of a screenplay, so they were left out.",
    scenes.some(({ html, body }) => html && /<img\s/i.test(body)) &&
      "Pictures are not part of a screenplay, so they were left out.",
  ]
    .filter(Boolean)
    .join(" ");
}
