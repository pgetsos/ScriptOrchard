// The files a manuscript can be exported as, and what a writer can choose for
// each. The dialog builds an address from the options, the server reads it.

import { cleanText } from "./doc.ts";

export const formats = {
  epub: { path: "epub", extension: "epub", name: "EPUB" },
  pdf: { path: "pdf", extension: "pdf", name: "PDF" },
  screenplay: {
    path: "pdf?layout=screenplay",
    extension: "pdf",
    name: "Screenplay",
  },
  word: { path: "word", extension: "docx", name: "Word" },
  markdown: { path: "manuscript", extension: "md", name: "Markdown" },
} as const;
export type Format = keyof typeof formats;

/** Width and height in points, 72 to an inch. */
export const pageSizes = {
  a4: { name: "A4", width: 595.28, height: 841.89 },
  letter: { name: "US Letter", width: 612, height: 792 },
  a5: { name: "A5", width: 419.53, height: 595.28 },
  trade: { name: "6 × 9 in", width: 432, height: 648 },
} as const;
export type PageSize = keyof typeof pageSizes;

export const wordStyles = {
  book: "Book",
  manuscript: "Standard manuscript",
} as const;
export type WordStyle = keyof typeof wordStyles;

export type ExportOptions = {
  format: Format;
  page: PageSize;
  /** Word only: a finished book, or what agents and publishers ask for. */
  style: WordStyle;
  /** Print scene titles. Otherwise a break separates scenes. */
  titles: boolean;
  /** A page that lists the chapters. */
  contents: boolean;
  /** Scene numbers in both margins of a screenplay. */
  numbers: boolean;
  /** Scene comments as Word comments. */
  comments: boolean;
};
export const defaultOptions = (format: Format): ExportOptions => ({
  format,
  page: format === "screenplay" ? "letter" : "a4",
  style: "book",
  titles: false,
  contents: true,
  numbers: false,
  comments: false,
});

const flags = ["titles", "contents", "numbers", "comments"] as const;
/** Options from an address, or the name of the first one that is not valid. */
export function readOptions(
  format: Format,
  query: Record<string, unknown>,
): ExportOptions | string {
  const options = defaultOptions(format);
  const { page, style } = query;
  if (page !== undefined) {
    if (typeof page !== "string" || !Object.hasOwn(pageSizes, page))
      return "page";
    options.page = page as PageSize;
  }
  if (style !== undefined) {
    if (typeof style !== "string" || !Object.hasOwn(wordStyles, style))
      return "style";
    options.style = style as WordStyle;
  }
  for (const flag of flags) {
    const value = query[flag];
    if (value === undefined) continue;
    if (value !== "0" && value !== "1") return flag;
    options[flag] = value === "1";
  }
  return options;
}
/** The address of an exported file. Usual choices are left out of it. */
export function exportUrl(
  book: string,
  { format, ...chosen }: Partial<ExportOptions> & { format: Format },
) {
  const [path, layout] = formats[format].path.split("?");
  const query = new URLSearchParams(layout);
  const usual = defaultOptions(format);
  for (const key of ["page", "style", ...flags] as const) {
    const value = chosen[key];
    if (value !== undefined && value !== usual[key])
      query.set(key, typeof value === "boolean" ? String(+value) : value);
  }
  query.set("book", book);
  return "/api/" + path + "?" + query;
}

/** The header that carries a sentence for the writer, percent-encoded. */
export const noticeHeader = "X-Export-Notice";
/** A file name from a title, without characters systems refuse. */
export const fileName = (title: string, extension: string) =>
  (Array.from(cleanText(title.slice(0, 400)))
    .slice(0, 100)
    .join("")
    .replace(/[\x00-\x1f\x7f<>:"/\\|?*\s]+/g, " ")
    .replace(/^[. ]+|[. ]+$/g, "") || "Manuscript") +
  "." +
  extension;
