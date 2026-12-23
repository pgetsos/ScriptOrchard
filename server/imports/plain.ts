import { inlineText, isDivider, type Inline } from "../../shared/doc.ts";
import type { HeadingChoice, Reading } from "../../shared/imports.ts";
import { blank } from "../../shared/model.ts";
import { isHeading as isSceneHeading } from "../../shared/script.ts";
import { sortBook, type Part } from "./book.ts";
import { byline, complete, findings, readMarkdown } from "./markdown.ts";

// Reads a manuscript in plain text. Nothing in such a file says what a line
// is, so chapters are found by the words people use for them.

/** Whether a file without a format of its own is a screenplay. */
export function isScreenplay(text: string) {
  let found = 0;
  // A novel can mention one such line, but hardly in capitals and twice.
  for (const line of text.split("\n", 5000))
    if (/^(?:INT|EXT|I\/E|EST)[. ]/.test(line) && isSceneHeading(line))
      if (++found > 1) return true;
  return false;
}
/** Whether the headings of a text have the signs of Markdown. */
const isMarkdown = (text: string) =>
  (text.match(/^#{1,4} \S/gm)?.length ?? 0) > 1;

const tens = "(?:twenty|thirty|forty|fifty|sixty)";
const units = "(?:one|two|three|four|five|six|seven|eight|nine)";
const number = [
  "\\d{1,4}(?:st|nd|rd|th|ος|ο|η)?",
  "[ivxlcdm]{1,8}",
  "[α-ω]{1,3}[ʹ΄'’]?",
  tens + "(?:[- ]" + units + ")?",
  units,
  "ten|eleven|twelve|(?:thir|four|fif|six|seven|eigh|nine)teen",
  "(?:the )?(?:first|second|third|fourth|fifth|last)",
  "πρώτο|πρωτο|δεύτερο|δευτερο|τρίτο|τριτο|τέταρτο|τεταρτο|πέμπτο|πεμπτο|έκτο|εκτο|έβδομο|εβδομο|όγδοο|ογδοο|ένατο|ενατο|δέκατο|δεκατο",
].join("|");
const line = (words: string) =>
  new RegExp(
    `^(?:${words})\\s+(?:${number})(?![\\p{L}\\p{N}])(.{0,90})$`,
    "iu",
  );
const acts = line(
    "part|act|book|volume|μέρος|μερος|πράξη|πραξη|βιβλίο|teil|buch|akt|partie|acte|parte|libro|часть|część|deel",
  ),
  chapters = line(
    "chapter|κεφάλαιο|κεφαλαιο|kapitel|chapitre|cap[íi]tulo|capitolo|глава|rozdział|hoofdstuk|kapittel|luku|bölüm",
  );
/** "Chapter 3", "Chapter 3: The mill" and "Chapter 3 The mill". */
function matches(pattern: RegExp, text: string) {
  const more = pattern.exec(text)?.[1].trim();
  return (
    more !== undefined &&
    (/^(?:[.:–—-]|$)/.test(more) || /^[\p{Lu}\d"“«].*[^.,;]$/u.test(more))
  );
}
const ends =
  /^(?:prologue|epilogue|foreword|afterword|interlude|πρόλογος|επίλογος|prolog|epilog|prólogo|epílogo|prologo|epilogo|пролог|эпилог)(?:\s*[.:–—-].{0,90})?$/iu;
const isChapter = (text: string) => matches(chapters, text) || ends.test(text);
/** A number on a line of its own. */
const bare = /^(?:\d{1,3}|[IVXLC]{1,7})\.?$/;

/** Lines between empty ones, and how many empty ones stand above. */
type Group = { lines: string[]; gap: number };
function groupsOf(text: string) {
  const groups: Group[] = [];
  let gap = 0,
    open = false;
  for (const line of text.split("\n")) {
    if (!line.trim()) {
      open = false;
      gap++;
    } else if (open) groups.at(-1)!.lines.push(line.trimEnd());
    else {
      groups.push({ lines: [line.trimEnd()], gap });
      gap = 0;
      open = true;
    }
  }
  return groups;
}
/** What a line stands for: part of a paragraph, all of one, or a verse. */
function shapeOf(groups: Group[]) {
  let inner = 0,
    full = 0,
    longest = 0;
  for (const { lines } of groups)
    for (const [i, line] of lines.entries()) {
      longest = Math.max(longest, line.length);
      if (i === lines.length - 1) continue;
      inner++;
      if (line.length > 45) full++;
    }
  // Lines that were broken at a column are all about as long as that.
  if (longest < 101 && full > inner * 0.6) return "part";
  return longest > 120 || groups.length === 1 ? "paragraph" : "verse";
}

const paragraph = (lines: string[]): Part => ({
  type: "paragraph",
  inline: lines.flatMap((line, i): Inline[] => [
    ...(i ? [{ br: true } as const] : []),
    { text: line.trim() },
  ]),
});
/**
 * Joins lines that were broken at a column. Where the first line of each
 * paragraph is indented, it starts a new one.
 */
function joined(lines: string[]): Part[] {
  const indent = /^(?:\s{2,}|\t)/,
    all = lines.every((line) => indent.test(line));
  const out: string[][] = [];
  for (const line of lines)
    if (out.length && (all || !indent.test(line)))
      out.at(-1)!.push(line.trim());
    else out.push([line.trim()]);
  return out.map((words) => paragraph([words.join(" ")]));
}

/** A text as headings, breaks between scenes and paragraphs. */
export function plainParts(text: string): Part[] {
  let groups = groupsOf(text);
  const shape = shapeOf(groups);
  if (shape === "paragraph")
    groups = groups.flatMap(({ lines, gap }) =>
      lines.map((line, i) => ({ lines: [line], gap: i ? 0 : gap })),
    );
  const named = groups.some(({ lines }) => isChapter(lines[0].trim())),
    numbered = !named && countsUp(groups);
  // Short lines with much space above are titles as well.
  const spaced = new Set(
    numbered
      ? []
      : groups.filter(
          ({ lines, gap }, i) =>
            i &&
            gap > 2 &&
            gap > (groups[i + 1]?.gap ?? gap) &&
            lines.length === 1 &&
            lines[0].length < 80 &&
            /[\p{L}\p{N})]$/u.test(lines[0]),
        ),
  );
  return groups.flatMap((group, i): Part[] => {
    const { lines } = group,
      first = lines[0].trim(),
      alone = lines.length === 1;
    const title = (level: number): Part[] => [
      {
        type: "heading",
        level,
        // The title of a chapter can stand on the line below its number.
        inline: [{ text: lines.map((line) => line.trim()).join(": ") }],
      },
    ];
    if (alone || (lines.length === 2 && lines[1].length < 80)) {
      if (matches(acts, first)) return title(1);
      if (isChapter(first)) return title(2);
    }
    if (
      (numbered && alone && bare.test(first)) ||
      (spaced.size > 1 && spaced.has(group))
    )
      // The name of a part is followed by that of its first chapter.
      return title(
        spaced.has(groups[i + 1]) ||
          isChapter(groups[i + 1]?.lines[0].trim() ?? "")
          ? 1
          : 2,
      );
    if (alone && isDivider(first)) return [{ type: "divider", text: first }];
    return shape === "part" ? joined(lines) : [paragraph(lines)];
  });
}
/** Whether numbers on lines of their own count from 1, as chapters do. */
function countsUp(groups: Group[]) {
  const found = groups
    .filter(({ lines }) => lines.length === 1 && bare.test(lines[0].trim()))
    .map(({ lines }) => lines[0].trim().replace(".", ""));
  const [first, second] = found;
  return (
    found.length > 1 &&
    ((first === "1" && second === "2") || (first === "I" && second === "II"))
  );
}

export function readPlain(text: string, wanted?: HeadingChoice): Reading {
  if (isMarkdown(text)) return readMarkdown(text, wanted);
  const found = findings(),
    parts = plainParts(text);
  const p = blank();
  // The name of the book can stand above everything else, and the name of the
  // writer below it.
  const [title, below] = parts.map((part, i) =>
    i < 2 && part.type === "paragraph" ? inlineText(part.inline) : "",
  );
  const author = byline.exec(below ?? "")?.[1];
  if (
    title &&
    title.length < 150 &&
    !title.includes("\n") &&
    (author || (parts[1]?.type === "heading" && !/[.,;:!?…]$/.test(title)))
  ) {
    p.title = title;
    p.author = author ?? "";
    parts.splice(0, author ? 2 : 1);
  }
  sortBook(p, parts, {
    roles: { 1: "act", 2: "chapter" },
    breaks: false,
    finish: (blocks) => blocks,
  });
  return complete(p, found, []);
}
