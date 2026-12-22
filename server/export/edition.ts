import { createHash } from "node:crypto";
import { inflateSync } from "node:zlib";
import type { Project, Publishing, Scene } from "../../shared/model.ts";
import { cleanText, isRun, type Inline } from "../../shared/doc.ts";
import type { ExportOptions } from "../../shared/exports.ts";
import type { Block } from "../../shared/doc.ts";
import {
  bookTitle,
  sceneBlocks,
  structure,
  type BookAct,
  type BookChapter,
} from "../../shared/scenes.ts";
import { isHeading } from "../../shared/script.ts";
import { bookLanguage, isRtl, wordsIn } from "./language.ts";

// Everything a format needs to know about the book it writes, prepared once.

export type Picture = { mime: string; data: Uint8Array };
/** What the project itself doesn't hold. */
export type Extra = {
  /** A UUID that stays the same for each export of this project. */
  id?: string;
  /** When the exported revision was saved. */
  date?: Date;
  cover?: Pick<Picture, "data">;
};
export type Manuscript = Pick<
  Project,
  "title" | "author" | "language" | "publishing" | "acts"
>;
/** The part of a project that is printed, and nothing else. */
export const manuscriptOf = (
  { title, author, language, publishing, acts }: Project,
  { comments }: ExportOptions,
): Manuscript => ({
  title,
  author,
  ...(language ? { language } : {}),
  // The cover is a file of its own.
  publishing: { ...publishing, cover: undefined },
  acts: acts.map((act) => ({
    id: act.id,
    title: act.title,
    chapters: act.chapters.map((chapter) => ({
      id: chapter.id,
      title: chapter.title,
      scenes: chapter.scenes.map((scene) => ({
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

export type Edition = {
  title: string;
  /** Empty when the project names nobody. */
  author: string;
  language: string;
  rtl: boolean;
  words: ReturnType<typeof wordsIn>;
  acts: BookAct[];
  copyright: string[];
  dedication: string[];
  publishing: Publishing;
  options: ExportOptions;
  id: string;
  date: Date;
  cover?: Picture;
  /** Why the cover can't be used. */
  problem?: string;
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
export const webLinks = (inline: Inline[]) =>
  inline.map((part) => {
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

/** The most dots a cover may have. More would need too much memory. */
const mostDots = 50_000_000;
/** A cover every reader can show, or a sentence that says what is wrong. */
function readableCover(cover?: Extra["cover"]): {
  cover?: Picture;
  problem?: string;
} {
  if (!cover) return {};
  const data = Buffer.from(
    cover.data.buffer,
    cover.data.byteOffset,
    cover.data.byteLength,
  );
  if (data.subarray(0, 3).toString("hex") === "ffd8ff")
    return { cover: { mime: "image/jpeg", data } };
  if (
    data.length < 33 ||
    data.subarray(0, 8).toString("hex") !== "89504e470d0a1a0a"
  )
    return {
      problem: "The cover is not a PNG or JPEG picture, so it was left out.",
    };
  if (data.readUInt32BE(16) * data.readUInt32BE(20) > mostDots)
    return {
      problem: "The cover is larger than 50 megapixels, so it was left out.",
    };
  if (!wholePng(data))
    return { problem: "The cover is damaged, so it was left out." };
  return { cover: { mime: "image/png", data } };
}
/** Whether the dots of a PNG can be unpacked. */
function wholePng(data: Buffer) {
  const parts: Buffer[] = [];
  for (let at = 8; at + 12 <= data.length;) {
    const size = data.readUInt32BE(at);
    if (data.toString("latin1", at + 4, at + 8) === "IDAT")
      parts.push(data.subarray(at + 8, at + 8 + size));
    at += size + 12;
  }
  try {
    // At most four channels of two bytes each, and a byte for every row.
    inflateSync(Buffer.concat(parts), { maxOutputLength: mostDots * 9 });
    return parts.length > 0;
  } catch {
    return false;
  }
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
  const { cover, problem } = readableCover(extra.cover);
  const isbn = publishing.isbn?.trim();
  return {
    title: bookTitle(p),
    author: cleanText(p.author).replace(/\s+/g, " ").trim(),
    language,
    rtl: isRtl(language),
    words,
    acts: structure(p, words),
    copyright: [
      ...lines(publishing.copyright),
      ...(isbn ? ["ISBN " + cleanText(isbn)] : []),
    ],
    dedication: lines(publishing.dedication),
    publishing,
    options,
    id: id ?? derivedId(p),
    date: usableDate(date),
    ...(cover ? { cover } : {}),
    ...(problem ? { problem } : {}),
  };
}

/** The scenes of a chapter that have something to print. */
export function printed(
  { chapter }: BookChapter,
  { options }: Edition,
): { title: string; blocks: Block[]; scene: Scene }[] {
  return chapter.scenes
    .map((scene) => {
      const title = cleanText(scene.title).replace(/\s+/g, " ").trim();
      return {
        // "INT. HOUSE - NIGHT" is part of the text, however it is stored.
        title: options.titles || isHeading(title) ? title : "",
        blocks: sceneBlocks(scene),
        scene,
      };
    })
    .filter(({ title, blocks }) => title || blocks.length);
}
