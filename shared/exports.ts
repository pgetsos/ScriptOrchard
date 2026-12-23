// The files a manuscript can be exported as, and what a writer can choose for
// each. The dialog builds an address from the options, the server reads it.

import { cleanText } from "./doc.ts";
import type { Message } from "./message.ts";

// i18n: name
export const formats = {
  epub: { path: "epub", extension: "epub", name: "EPUB" },
  pdf: { path: "pdf", extension: "pdf", name: "PDF" },
  screenplay: {
    path: "pdf?layout=screenplay",
    extension: "pdf",
    name: "Screenplay",
  },
  finalDraft: { path: "final-draft", extension: "fdx", name: "Final Draft" },
  word: { path: "word", extension: "docx", name: "Word" },
  markdown: { path: "manuscript", extension: "md", name: "Markdown" },
  chapters: { path: "chapters", extension: "zip", name: "Markdown chapters" },
  text: { path: "text", extension: "txt", name: "Plain text" },
} as const;
export type Format = keyof typeof formats;

/** Width and height in points, 72 to an inch. */
// i18n: name
export const pageSizes = {
  a4: { name: "A4", width: 595.28, height: 841.89 },
  letter: { name: "US Letter", width: 612, height: 792 },
  a5: { name: "A5", width: 419.53, height: 595.28 },
  pocket: { name: "5 × 8 in", width: 360, height: 576 },
  digest: { name: "5.5 × 8.5 in", width: 396, height: 612 },
  trade: { name: "6 × 9 in", width: 432, height: 648 },
} as const;
/** A finished book, or what agents and publishers ask for. */
// i18n
export const styles = {
  book: "Book",
  manuscript: "Standard manuscript",
} as const;
// "standard" is what the style asks for: a book has "⁂" between scenes, a
// manuscript has "#".
// i18n
export const fonts = {
  standard: "Standard",
  serif: "Serif",
  sans: "Sans serif",
  mono: "Typewriter",
} as const;
// i18n
export const spacings = {
  standard: "Standard",
  single: "Single",
  wide: "One and a half",
  double: "Double",
} as const;
// i18n
export const headings = {
  standard: "Centred",
  left: "At the margin",
  capitals: "Capitals",
  numbered: "Number above the title",
} as const;
// i18n
export const marks = {
  standard: "Standard",
  asterism: "⁂",
  stars: "* * *",
  hash: "#",
  line: "Short line",
  space: "Empty space",
} as const;
export type PageSize = keyof typeof pageSizes;
export type Style = keyof typeof styles;
export type Font = keyof typeof fonts;
export type Spacing = keyof typeof spacings;
export type HeadingStyle = keyof typeof headings;
export type SceneMark = keyof typeof marks;

const choices = {
  page: pageSizes,
  style: styles,
  font: fonts,
  spacing: spacings,
  heading: headings,
  mark: marks,
} as const;
/** Pages before and after the story. Those with a text need one to be printed. */
export const frontPages = [
  "halfTitle",
  "titlePage",
  "copyright",
  "dedication",
  "epigraph",
  "contents",
] as const;
export const backPages = ["acknowledgements", "about", "alsoBy"] as const;
const flags = [
  "cover",
  ...frontPages,
  ...backPages,
  "titles",
  "numbers",
  "comments",
  "mirror",
] as const;
export type Choice = keyof typeof choices;
export type Flag = (typeof flags)[number];

export type ExportOptions = {
  format: Format;
  page: PageSize;
  style: Style;
  font: Font;
  spacing: Spacing;
  /** How the name of a chapter is set. */
  heading: HeadingStyle;
  /** What stands between two scenes. */
  mark: SceneMark;
  /** The picture on the cover, in EPUB and PDF files. */
  cover: boolean;
  /** A page with nothing but the title, before the title page. */
  halfTitle: boolean;
  titlePage: boolean;
  copyright: boolean;
  dedication: boolean;
  epigraph: boolean;
  /** A page that lists the chapters. */
  contents: boolean;
  acknowledgements: boolean;
  /** About the author. */
  about: boolean;
  alsoBy: boolean;
  /** Print scene titles. Otherwise a mark separates scenes. */
  titles: boolean;
  /** Scene numbers in both margins of a screenplay. */
  numbers: boolean;
  /** Scene comments as Word comments. */
  comments: boolean;
  /** Wider margins at the binding, and parts that start on a right page. */
  mirror: boolean;
};
export const defaultOptions = (format: Format): ExportOptions => ({
  format,
  page: format === "screenplay" ? "letter" : "a4",
  style: "book",
  font: "standard",
  spacing: "standard",
  heading: "standard",
  mark: "standard",
  cover: true,
  halfTitle: false,
  titlePage: true,
  copyright: true,
  dedication: true,
  epigraph: true,
  contents: true,
  acknowledgements: true,
  about: true,
  alsoBy: true,
  titles: false,
  numbers: false,
  comments: false,
  mirror: false,
});

const book: readonly Format[] = ["epub", "pdf", "word"];
/** Whether a choice changes anything in the file that these options make. */
export function applies(
  name: Choice | Flag,
  { format, style }: Pick<ExportOptions, "format" | "style">,
) {
  const paged = format === "pdf" || format === "word",
    script = format === "screenplay" || format === "finalDraft";
  switch (name) {
    case "page":
      return paged || format === "screenplay";
    case "style":
    case "font":
    case "spacing":
      return paged;
    case "heading":
    case "mark":
      return book.includes(format);
    case "titles":
      return !script;
    case "numbers":
      return script;
    case "comments":
      return format === "word" || format === "finalDraft";
  }
  // What is left belongs to finished books.
  if (!book.includes(format) || (paged && style === "manuscript")) return false;
  if (name === "mirror") return format === "pdf";
  return name !== "cover" || format !== "word";
}
/** Word lays out its files itself, so nobody else can show their pages. */
export const hasPreview = (format: Format) =>
  format === "epub" || format === "pdf" || format === "screenplay";
/** The page sizes of a format. A screenplay has only two. */
export const papersOf = (format: Format) =>
  format === "screenplay"
    ? (["letter", "a4"] as const)
    : (Object.keys(pageSizes) as PageSize[]);

/** Options for the usual ways to publish, for writers who don't want to choose. */
// i18n: name
export const builtIn = [
  { id: "ebook", name: "E-book", options: defaultOptions("epub") },
  {
    id: "paperback",
    name: "Paperback",
    options: {
      ...defaultOptions("pdf"),
      page: "trade",
      mirror: true,
      halfTitle: true,
      // Printers want the cover as a file of its own.
      cover: false,
    },
  },
  {
    id: "agents",
    name: "Manuscript for agents",
    options: { ...defaultOptions("word"), style: "manuscript" },
  },
  {
    id: "screenplay",
    name: "Screenplay",
    options: defaultOptions("screenplay"),
  },
] as const satisfies { id: string; name: string; options: ExportOptions }[];

/** One value from an address, a request or a preset, or undefined. */
function valueOf(
  name: Choice | Flag,
  value: unknown,
): string | boolean | undefined {
  if (Object.hasOwn(choices, name))
    return typeof value === "string" &&
      Object.hasOwn(choices[name as Choice], value)
      ? value
      : undefined;
  if (typeof value === "boolean") return value;
  return value === "1" ? true : value === "0" ? false : undefined;
}
const names = [
  ...(Object.keys(choices) as Choice[]),
  ...flags,
] as const satisfies (keyof ExportOptions)[];
/** A screenplay on the page of a paperback would lose half of each line. */
function fitting(options: ExportOptions) {
  const papers: readonly PageSize[] = papersOf(options.format);
  if (!papers.includes(options.page))
    options.page = defaultOptions(options.format).page;
  return options;
}
/** Options from an address, or the name of the first one that is not valid. */
export function readOptions(
  format: Format,
  given: Record<string, unknown>,
): ExportOptions | string {
  const options = defaultOptions(format);
  for (const name of names) {
    if (given[name] === undefined) continue;
    const value = valueOf(name, given[name]);
    if (value === undefined) return name;
    Object.assign(options, { [name]: value });
  }
  return fitting(options);
}
/** Options that were saved. What this version doesn't know is ignored. */
export function savedOptions(given: Record<string, unknown>): ExportOptions {
  const { format } = given;
  const options = defaultOptions(
    typeof format === "string" && Object.hasOwn(formats, format)
      ? (format as Format)
      : "epub",
  );
  for (const name of names) {
    const value = valueOf(name, given[name]);
    if (value !== undefined) Object.assign(options, { [name]: value });
  }
  return fitting(options);
}
/** Whether two sets of options make the same file. */
export const sameOptions = (a: ExportOptions, b: ExportOptions) =>
  a.format === b.format &&
  names.every((name) => a[name] === b[name] || !applies(name, a));
/** The address of an exported file. Usual choices are left out of it. */
export function exportUrl(
  book: string,
  { format, ...chosen }: Partial<ExportOptions> & { format: Format },
) {
  const [path, layout] = formats[format].path.split("?");
  const query = new URLSearchParams(layout);
  const usual = defaultOptions(format);
  for (const name of names) {
    const value = chosen[name];
    if (value !== undefined && value !== usual[name])
      query.set(name, typeof value === "boolean" ? String(+value) : value);
  }
  query.set("book", book);
  return "/api/" + path + "?" + query;
}

// Which chapters and scenes go into a file. A list of parts names scenes, or
// whole chapters and acts, so that it stays short and new scenes of a chosen
// chapter belong to it.

type Acts = readonly {
  id: string;
  chapters: readonly { id: string; scenes: readonly { id: string }[] }[];
}[];
/** More than any book has, and little enough to read at once. */
const mostParts = 20_000;
/** A list of parts from a request, or undefined for anything else. */
export const readParts = (value: unknown) =>
  Array.isArray(value) &&
  value.length <= mostParts &&
  value.every((id) => typeof id === "string" && id.length <= 200)
    ? (value as string[])
    : undefined;
/** The scenes, and chapters without scenes, that a list of parts names. */
export function chosenIn(acts: Acts, parts: Iterable<string>) {
  const wanted = new Set(parts),
    chosen = new Set<string>();
  for (const act of acts)
    for (const chapter of act.chapters) {
      const whole = wanted.has(act.id) || wanted.has(chapter.id);
      if (whole && !chapter.scenes.length) chosen.add(chapter.id);
      for (const { id } of chapter.scenes)
        if (whole || wanted.has(id)) chosen.add(id);
    }
  return chosen;
}
/** The shortest list of parts for some scenes, or undefined for all of them. */
export function partsOf(acts: Acts, chosen: ReadonlySet<string>) {
  const parts: string[] = [];
  let all = true;
  for (const act of acts) {
    const inside: string[] = [];
    let full = act.chapters.length > 0;
    for (const { id, scenes } of act.chapters) {
      const some = scenes.filter((scene) => chosen.has(scene.id));
      if (scenes.length ? some.length === scenes.length : chosen.has(id))
        inside.push(id);
      else {
        full = false;
        for (const scene of some) inside.push(scene.id);
      }
    }
    if (full) parts.push(act.id);
    else for (const id of inside) parts.push(id);
    all &&= full || !act.chapters.length;
  }
  return all ? undefined : parts;
}

// A preview is made by the same code as the file, and shown in the export page.

/**
 * A page of a PDF: its letters and lines, at their places, as an SVG picture.
 * Photos are not copied into it.
 */
export type Sheet = {
  svg: string;
  pictures: {
    /** A media id, or "cover". */
    id: string;
    x: number;
    y: number;
    width: number;
    height: number;
  }[];
};
export type PagePreview = {
  sheets: Sheet[];
  /** Size of a page in points. */
  width: number;
  height: number;
  /** How many pages the file has. */
  pages: number;
};
/** The first pages of an e-book, as they are in the file. */
export type BookPreview = {
  css: string;
  language: string;
  rtl: boolean;
  /** What stands between the body tags of each page. */
  documents: { id: string; body: string }[];
  /** How many pages the book has. */
  count: number;
};

/** The header that carries sentences for the writer, percent-encoded. */
export const noticeHeader = "X-Export-Notice";
/**
 * What the writer is told about a file. The server joins them in English, and
 * src/fileNotices.ts finds them again to show them in another language.
 */
// i18n
export const notices = {
  textOnly:
    "Text files hold no pictures. Their descriptions stand in their place.",
  coverLarge: "The cover is larger than 50 megapixels, so it was left out.",
  coverDamaged: "The cover is damaged, so it was left out.",
  coverKind: "The cover is not a PNG or JPEG picture, so it was left out.",
  names:
    "Final Draft has scenes only, so the names of acts and chapters are not in this file.",
  footnotes: "Footnotes are not part of a screenplay, so they were left out.",
  scriptPictures:
    "Pictures are not part of a screenplay, so they were left out.",
  missing: {
    one: "One picture is missing from this project, so it was left out.",
    other: "{n} pictures are missing from this project, so they were left out.",
  },
  damaged: {
    one: "One picture is damaged or not a PNG, JPEG, GIF or WebP file, so it was left out.",
    other:
      "{n} pictures are damaged or not PNG, JPEG, GIF or WebP files, so they were left out.",
  },
  large: {
    one: "One picture is larger than 20 MB or 50 megapixels, so it was left out.",
    other:
      "{n} pictures are larger than 20 MB or 50 megapixels, so they were left out.",
  },
  together: {
    one: "One picture was left out, as the pictures are too large for one file together.",
    other:
      "{n} pictures were left out, as the pictures are too large for one file together.",
  },
  kind: {
    one: "One picture was left out, as this kind of file can't show it. Use PNG or JPEG instead.",
    other:
      "{n} pictures were left out, as this kind of file can't show them. Use PNG or JPEG instead.",
  },
  // The longer one comes first, as the other would take "and others" for a sign.
  manySigns:
    "{n} characters are not in the PDF fonts and show as \ufffd: {signs} and others. Word and EPUB files keep them.",
  signs: {
    one: "One character is not in the PDF fonts and shows as \ufffd: {signs}. Word and EPUB files keep them.",
    other:
      "{n} characters are not in the PDF fonts and show as \ufffd: {signs}. Word and EPUB files keep them.",
  },
} as const satisfies Record<string, Message["text"]>;
/** A file name from a title, without characters systems refuse. */
export const fileName = (title: string, extension: string) =>
  (Array.from(cleanText(title.slice(0, 400)))
    .slice(0, 100)
    .join("")
    .replace(/[\x00-\x1f\x7f<>:"/\\|?*\s]+/g, " ")
    .replace(/^[. ]+|[. ]+$/g, "") || "Manuscript") +
  "." +
  extension;
