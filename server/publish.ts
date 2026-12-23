import type { Project } from "../shared/model.ts";
import {
  defaultOptions,
  type ExportOptions,
  type Format,
} from "../shared/exports.ts";
import { bookFile, bookPreview } from "./export/book.ts";
import { chaptersFile } from "./export/chapters.ts";
import { docxFile } from "./export/docx.ts";
import {
  edition,
  type Edition,
  type Extra,
  type Manuscript,
} from "./export/edition.ts";
import { epubFile, epubPreview } from "./export/epub.ts";
import { finalDraftFile } from "./export/final-draft.ts";
import { markdownFile } from "./export/markdown.ts";
import { leftOut as leftOutNotice, shows } from "./export/pictures.ts";
import { plainFile } from "./export/plain.ts";
import { screenplayFile, screenplayPreview } from "./export/screenplay.ts";

/** How many pages of a PDF a preview shows. */
const previewPages = 20;
export type Made = {
  data: Uint8Array;
  /** What the writer should know about the file. Usually empty. */
  notice: string;
};
/** What was left out of a file, and anything else its writer should know. */
function noticeOf(
  { options: { format }, problem, leftOut }: Edition,
  more = "",
) {
  const pictures =
    shows[format].length || !leftOut.size
      ? leftOutNotice(leftOut)
      : "Text files hold no pictures. Their descriptions stand in their place.";
  // Only these formats have a cover.
  const cover = format === "epub" || format === "pdf" ? problem : "";
  return [cover, pictures, more].filter(Boolean).join(" ");
}
/** Writes a manuscript in the format its options name. */
export async function make(
  p: Manuscript,
  options: ExportOptions,
  extra?: Extra,
): Promise<Made> {
  const e = edition(p, options, extra);
  const done = (data: Uint8Array, notice = "") => ({
    data,
    notice: noticeOf(e, notice),
  });
  switch (options.format) {
    case "epub":
      return done(epubFile(e));
    case "word":
      return done(await docxFile(e));
    case "markdown":
      return done(markdownFile(e));
    case "chapters":
      return done(chaptersFile(e));
    case "text":
      return done(plainFile(e));
    case "finalDraft": {
      const { data, notice } = finalDraftFile(e);
      return done(data, notice);
    }
    case "pdf":
    case "screenplay": {
      const file = options.format === "pdf" ? bookFile : screenplayFile;
      const { data, notice } = await file(e);
      return done(data, notice);
    }
  }
}

/** The first pages of a file as JSON, made by the same code as the file. */
export function preview(
  p: Manuscript,
  options: ExportOptions,
  extra?: Extra,
): Made {
  const e = edition(p, options, extra);
  const { format } = options;
  const { notice = "", ...shown } =
    format === "epub"
      ? { ...epubPreview(e), notice: "" }
      : format === "pdf"
        ? bookPreview(e, previewPages)
        : format === "screenplay"
          ? screenplayPreview(e, previewPages)
          : {};
  return {
    data: new TextEncoder().encode(JSON.stringify(shown)),
    notice: noticeOf(e, notice),
  };
}

type Chosen = Partial<Omit<ExportOptions, "format">>;
const options = (format: Format, chosen?: Chosen) => ({
  ...defaultOptions(format),
  ...chosen,
});
export const epub = (p: Project, chosen?: Chosen, extra?: Extra) =>
  Buffer.from(epubFile(edition(p, options("epub", chosen), extra)));
export const word = (p: Project, chosen?: Chosen, extra?: Extra) =>
  docxFile(edition(p, options("word", chosen), extra));
export async function pdf(
  p: Project,
  screenplay = false,
  chosen?: Chosen,
  extra?: Extra,
) {
  const format = screenplay ? "screenplay" : "pdf";
  return Buffer.from((await make(p, options(format, chosen), extra)).data);
}
