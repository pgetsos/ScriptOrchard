import {
  decodeText,
  type Decoded,
  type Encoding,
} from "../../shared/encodings.ts";
import { cleanText } from "../../shared/doc.ts";
import {
  contentsOf,
  type Found,
  type HeadingChoice,
  type Kind,
  type Reading,
} from "../../shared/imports.ts";
import { isRepairable, mend } from "../../shared/mend.ts";
import type { Project } from "../../shared/model.ts";
import { isNewer, leftOut, newerFile } from "../../shared/newer.ts";
import { schema } from "../../shared/schema.ts";
import { isSystemFile, zipNames } from "../unzip.ts";
import { isScreenplay } from "./plain.ts";
import { ImportError } from "./problem.ts";

// Finds out what a file is and reads it. Runs in a worker: see worker.ts. Each
// reader is loaded when a file needs it.

export type How = {
  /** The end of the file's name, such as "docx". */
  type: string;
  /** What the writer chose where a file can be read in several ways. */
  headings?: HeadingChoice;
  encoding?: Encoding;
};

const choose =
  "Choose a Word document (.docx), a Final Draft or Fountain screenplay, a text or Markdown file, a Scrivener project or NovelCrafter export (.zip) or a Script Orchard file.";

// Files that belong into an open game. They have one way in, which is there.
const gameFile =
  "This is a game file. Open a project and choose it under Game → Export → Restore a game.";
const twineStory =
  "This is a Twine story. Open a project and choose it under Game → Export → Import from Twine.";

/** The text of a file, and how sure that is. */
function textOf(file: Buffer, wanted?: Encoding) {
  const text = decodeText(file, wanted);
  if (!text) throw new ImportError("This file holds no text. " + choose);
  if (text.text.length > longest)
    throw new ImportError(
      "This file holds more text than can be read at once. Split it and import the parts.",
    );
  return { ...text, text: cleanText(text.text.replace(/\r\n?/g, "\n")) };
}
const longest = 16_000_000;
/** Says which letters were a guess, and how many are lost. */
export const withLetters = (
  reading: Reading,
  { encoding, damaged }: Omit<Decoded, "text">,
): Reading => ({
  ...reading,
  ...(encoding ? { encoding } : {}),
  ...(damaged
    ? { moved: [...(reading.moved ?? []), { key: "damaged", n: damaged }] }
    : {}),
});
const markdown = /^(?:md|markdown|mdown|mkdn?)$/,
  chapterFile = /\.(?:md|markdown|mdown|mkdn?|txt|text)$/i;
/** Reads a file whose kind is known. */
async function readAs(
  kind: Kind,
  file: Buffer,
  { headings, encoding }: How,
): Promise<Reading> {
  switch (kind) {
    case "word":
      return (await import("../read-word.ts")).readWord(file, headings);
    case "novelcrafter":
      return (await import("../import.ts")).readArchive(file);
    case "fountain": {
      const { text, ...how } = textOf(file, encoding);
      const { readFountain } = await import("../../shared/fountain.ts");
      return withLetters(readFountain(text), how);
    }
    case "markdown": {
      const { text, ...how } = textOf(file, encoding);
      const { readMarkdown } = await import("./markdown.ts");
      return withLetters(readMarkdown(text, headings), how);
    }
    case "text": {
      const { text, ...how } = textOf(file, encoding);
      const { readPlain } = await import("./plain.ts");
      return withLetters(readPlain(text, headings), how);
    }
    case "rtf":
      return (await import("./rich-text.ts")).readRichText(file, headings);
    case "scrivener":
      return (await import("./scrivener.ts")).readScrivener(file, headings);
    case "chapters":
      return (await import("./chapters.ts")).readChapters(
        file,
        chapterFile,
        encoding,
      );
    case "finalDraft":
      return (await import("./final-draft.ts")).readFinalDraft(file);
    default:
      throw new ImportError("Invalid file. " + choose);
  }
}

/** Whatever the file is called. In UTF-16 every other byte is 0. */
const isFinalDraft = (file: Buffer) =>
  /^[^<]{0,3}<\?xml[^>]{0,200}>\s{0,9}<FinalDraft\b/.test(
    file.toString("latin1", 0, 1000).replaceAll("\0", ""),
  );
function kindOf(file: Buffer, { type, encoding }: How): Kind {
  const start = file.toString("latin1", 0, 8);
  if (start.startsWith("PK")) {
    const names = zipNames(file);
    if (names.includes("word/document.xml")) return "word";
    if (names.includes("novel.md")) return "novelcrafter";
    if (names.some((name) => /\.scrivx$/i.test(name) && !isSystemFile(name)))
      return "scrivener";
    if (names.some((name) => /(?:^|\/)game\.json$/.test(name)))
      throw new ImportError(gameFile);
    if (names.includes("content.xml"))
      throw new ImportError(
        "OpenDocument files can't be read yet. Save it as a Word document (.docx) and import that.",
      );
    if (names.some((name) => chapterFile.test(name) && !isSystemFile(name)))
      return "chapters";
    throw new ImportError(
      "Nothing in this ZIP archive can be imported. " + choose,
    );
  }
  if (start.startsWith("\xd0\xcf\x11\xe0"))
    throw new ImportError(
      "This is a Word document of the old kind (.doc), or one with a password. Save it as .docx without a password and import that.",
    );
  if (start.startsWith("%PDF"))
    throw new ImportError(
      "A PDF can't be imported, as it has pages instead of paragraphs. Import the file it was made from.",
    );
  if (/^\s{0,3}\{\\rtf/.test(start)) return "rtf";
  if (type === "scrivx")
    throw new ImportError(
      "This file holds only the outline of a Scrivener project. Compress the whole project, the folder that ends in .scriv, to a .zip file and import that.",
    );
  if (type === "fdr")
    throw new ImportError(
      "This is a script of Final Draft 7 or older (.fdr). Open it in a newer version, save it as .fdx and import that.",
    );
  if (type === "fdx" || type === "fdxt" || isFinalDraft(file))
    return "finalDraft";
  if (type === "fountain" || type === "spmd") return "fountain";
  if (markdown.test(type)) return "markdown";
  if (type === "txt" || type === "text") {
    const { text } = textOf(file, encoding);
    return isScreenplay(text) ? "fountain" : "text";
  }
  if (
    /^tw(?:ee)?$/.test(type) ||
    (/^html?$/.test(type) && file.includes("<tw-storydata"))
  )
    throw new ImportError(twineStory);
  return "json";
}

/** Project data as this app saves it. */
function readJson(file: Buffer): Found {
  let raw: unknown;
  try {
    raw = JSON.parse(file.toString().replace(/^\uFEFF/, ""));
  } catch {
    throw new ImportError("Invalid file. " + choose);
  }
  let checked = schema.safeParse(raw);
  // Somebody downloads a copy when the server refuses to save. That one has to
  // open again.
  if (checked.error?.issues.every(isRepairable))
    checked = schema.safeParse(mend(raw as Project));
  const { lines, variables } = Object(raw);
  if (!checked.success && Array.isArray(lines) && Array.isArray(variables))
    throw new ImportError(gameFile);
  if (!checked.success)
    throw new ImportError(isNewer(raw) ? newerFile : "Invalid file. " + choose);
  return found("json", { project: checked.data }, leftOut(raw, checked.data));
}
const found = (
  kind: Kind,
  { project, left = [], moved = [], media = [], ...rest }: Reading,
  lost: string[] = [],
): Found => ({
  ...rest,
  kind,
  project,
  contents: contentsOf(project),
  left,
  moved,
  media,
  lost,
});

/** Problems of an archive, in words for the writer. */
function explained(error: unknown) {
  const { code, message } = error as Error & { code?: string };
  if (
    code === "ERR_BUFFER_TOO_LARGE" ||
    /^(?:Archive too large|Too many files)/.test(message)
  )
    return new ImportError(
      "This file holds more text than can be read at once. Split it and import the parts.",
    );
  if (message === "Encrypted archive")
    return new ImportError(
      "This file is protected with a password. Save it without one and import that.",
    );
  return error;
}

export async function read(file: Buffer, how: How): Promise<Found> {
  if (!file.length) throw new ImportError("This file is empty.");
  let kind: Kind, reading: Reading;
  try {
    kind = kindOf(file, how);
    if (kind === "json") return readJson(file);
    reading = await readAs(kind, file, how);
  } catch (error) {
    throw explained(error);
  }
  // A reader that made something the project can't hold would lose it later.
  const { success, data: project } = schema.safeParse(reading.project);
  if (!success)
    throw new ImportError(
      "This file has a part that is larger than a project can hold. Split it and import the parts.",
    );
  return found(kind, { ...reading, project });
}
