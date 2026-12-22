import type { Project } from "../shared/model.ts";
import {
  defaultOptions,
  type ExportOptions,
  type Format,
} from "../shared/exports.ts";
import { bookFile } from "./export/book.ts";
import { docxFile } from "./export/docx.ts";
import { edition, type Extra, type Manuscript } from "./export/edition.ts";
import { epubFile } from "./export/epub.ts";
import { markdownFile } from "./export/markdown.ts";
import { screenplayFile } from "./export/screenplay.ts";

export type Made = {
  data: Uint8Array;
  /** What the writer should know about the file. Usually empty. */
  notice: string;
};
/** Writes a manuscript in the format its options name. */
export async function make(
  p: Manuscript,
  options: ExportOptions,
  extra?: Extra,
): Promise<Made> {
  const e = edition(p, options, extra);
  // The other formats have no cover.
  const notes = ["epub", "pdf"].includes(options.format) ? [e.problem] : [];
  const done = (data: Uint8Array, notice = "") => ({
    data,
    notice: [...notes, notice].filter(Boolean).join(" "),
  });
  switch (options.format) {
    case "epub":
      return done(epubFile(e));
    case "word":
      return done(await docxFile(e));
    case "markdown":
      return done(markdownFile(e));
    case "pdf":
    case "screenplay": {
      const file = options.format === "pdf" ? bookFile : screenplayFile;
      const { data, notice } = await file(e);
      return done(data, notice);
    }
  }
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
