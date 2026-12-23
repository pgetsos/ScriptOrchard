import {
  append,
  inlineText,
  isNote,
  toHtml,
  type Block,
  type Heading,
  type Inline,
} from "../../shared/doc.ts";
import type { HeadingChoice, Left, Tally } from "../../shared/imports.ts";
import { placeMarks, splitMarks } from "../../shared/marks.ts";
import {
  id,
  newAct,
  newChapter,
  newScene,
  type Project,
  type Scene,
} from "../../shared/model.ts";

// Sorts the paragraphs and headings of a document into acts, chapters and
// scenes. Every reader of prose ends here.

export type Part =
  | Block
  | { type: "title"; text: string }
  | { type: "author"; text: string }
  /** The words below a picture. */
  | { type: "caption"; inline: Inline[] }
  /** Something between two scenes. */
  | { type: "divider"; text: string };
export const isHeading = (part: Part | undefined): part is Heading =>
  part?.type === "heading";
export const oneLine = (text: string) =>
  splitMarks(text).text.replace(/\s+/g, " ").trim();
export const titleOf = (heading: Heading) =>
  oneLine(inlineText(heading.inline, " "));

export type Role = "title" | "act" | "chapter" | "scene";
export type Roles = Partial<Record<number, Role>>;

export const actWord =
  /^(?:part|act|book|volume|μέρος|μερος|πράξη|teil|partie|acte|parte|часть|część|deel)(?=[\s.:]|$)/iu;
const chapterWord =
  /^(?:chapter|prologue|epilogue|κεφάλαιο|κεφαλαιο|πρόλογος|επίλογος|kapitel|prolog|epilog|chapitre|capítulo|capitulo|capitolo|глава|rozdział|hoofdstuk)(?=[\s.:]|$)/iu;
/**
 * What the heading levels of a document stand for. Most people write a book
 * with Heading 1 for its chapters, others keep that for the parts. Where both
 * are possible the writer can choose.
 */
export function rolesOf(
  parts: Part[],
  wanted?: HeadingChoice,
  /** In Markdown, a title has to be a heading of the first level. */
  markdown = false,
): { roles: Roles; headings?: HeadingChoice } {
  const found = parts.filter(isHeading),
    count = [0, 0, 0, 0, 0, 0, 0];
  for (const { level } of found) count[level]++;
  const levels = count.flatMap((n, level) => (n ? [level] : []));
  const roles: Roles = {};
  const [first] = parts;
  const says = (level: number, word: RegExp) =>
    found.some((x) => x.level === level && word.test(titleOf(x)));
  // A single heading at the top, and no title, is the name of the book.
  if (
    levels.length > 1 &&
    !says(levels[0], actWord) &&
    !says(levels[0], chapterWord) &&
    count[levels[0]] === 1 &&
    isHeading(first) &&
    first.level === levels[0] &&
    (markdown || (count[levels[1]] > 1 && levels[1] === levels[0] + 1))
  )
    roles[levels.shift()!] = "title";
  // Smaller headings stand inside the text.
  const [top, second, third] = levels.filter(
    (level) => level < (markdown && roles[1] ? 5 : 4),
  );
  if (!second) {
    if (top) roles[top] = top > 2 && !roles[1] ? "scene" : "chapter";
    return { roles };
  }
  const usual = (): HeadingChoice => {
    if (says(top, actWord) || says(second, chapterWord)) return "acts";
    if (says(top, chapterWord)) return "chapters";
    // Nothing stands between the name of a part and its first chapter.
    if (markdown)
      return third ||
        parts.every(
          (part, i) =>
            !isHeading(part) || part.level !== top || isHeading(parts[i + 1]),
        )
        ? "acts"
        : "chapters";
    // Below a title of the first level, the second is for chapters, and a
    // level nobody used stands for the one that is missing.
    if (roles[1] && top === 2) return third ? "acts" : "chapters";
    return second === top + 1 && top < 3 ? "acts" : "chapters";
  };
  const headings = wanted ?? usual();
  if (headings === "acts") {
    roles[top] = "act";
    roles[second] = "chapter";
    if (third) roles[third] = "scene";
  } else {
    roles[top] = "chapter";
    roles[second] = "scene";
  }
  return { roles, headings };
}

export type Setting = {
  roles: Roles;
  /** Whether a break such as "***" separates scenes here. */
  breaks: boolean;
  /** Puts notes and comments in their places, once a scene is complete. */
  finish: (blocks: Block[], scene: Scene) => Block[];
};
const longestTitle = 2000;
/** Fills a new project. Returns the last scene. */
export function sortBook(
  p: Project,
  parts: Iterable<Part>,
  { roles, breaks, finish }: Setting,
): Scene {
  let act = p.acts[0],
    chapter = act.chapters[0],
    scene = chapter.scenes[0],
    body: Block[] = [],
    titled = false,
    signed = false,
    // Marks of a heading, which the text that follows takes along.
    waiting = "";
  // What the current act, chapter and scene already hold.
  let actUsed = false,
    chapterUsed = false,
    sceneUsed = false,
    divided = false;
  const deepest = Math.max(0, ...Object.keys(roles).map(Number));
  function flush() {
    if (waiting) write({ type: "paragraph", inline: [] });
    if (!body.length) return;
    scene.body = toHtml(finish(body, scene));
    scene.html = true;
    body = [];
  }
  function nextScene() {
    flush();
    if (sceneUsed) {
      scene = newScene();
      chapter.scenes.push(scene);
    }
    sceneUsed = true;
    divided = false;
  }
  function write(block: Block) {
    if (divided) nextScene();
    if (waiting && block.type === "paragraph") {
      block = { ...block, inline: [{ text: waiting }, ...block.inline] };
      waiting = "";
    }
    body.push(block);
    sceneUsed = true;
  }
  for (const part of parts) {
    if (part.type === "divider" || (part.type === "break" && breaks)) {
      divided = sceneUsed;
      continue;
    }
    if (part.type === "title" || part.type === "author") {
      const started = actUsed || chapterUsed || sceneUsed;
      if (!part.text) continue;
      if (started) write({ type: "paragraph", inline: [{ text: part.text }] });
      else if (part.type === "title") {
        // A title can take several lines.
        p.title = titled ? p.title + " " + part.text : part.text;
        titled = true;
      } else {
        const name = part.text.replace(/^by\s+/i, "");
        p.author = (signed ? p.author + ", " : "") + name;
        signed = true;
      }
      continue;
    }
    if (part.type === "caption") {
      const last = body.at(-1);
      if (last?.type === "image" && !last.caption) last.caption = part.inline;
      else write({ type: "paragraph", inline: part.inline });
      continue;
    }
    const role = isHeading(part) ? roles[part.level] : undefined;
    // Somebody gave a whole chapter the look of a heading.
    if (isHeading(part) && inlineText(part.inline).length > longestTitle) {
      write({ ...part, type: "paragraph" });
      continue;
    }
    if (!isHeading(part) || !role) {
      // Headings inside a scene are exported some levels deeper.
      const below = Math.max(3, deepest);
      write(
        isHeading(part) && part.level > below
          ? { ...part, level: part.level - below }
          : part,
      );
      continue;
    }
    const title = titleOf(part);
    if (role === "title" && !titled) {
      p.title = title;
      titled = true;
      continue;
    }
    if (role === "scene") {
      nextScene();
      scene.title = title;
    } else {
      flush();
      if (role === "chapter") {
        if (chapterUsed || sceneUsed) {
          chapter = newChapter();
          act.chapters.push(chapter);
        }
        chapter.title = title;
        chapterUsed = true;
      } else {
        if (actUsed || chapterUsed || sceneUsed) {
          act = newAct();
          p.acts.push(act);
        }
        act.title = title;
        actUsed = true;
        chapter = act.chapters[0];
        chapterUsed = false;
      }
      scene = chapter.scenes[0];
      sceneUsed = divided = false;
    }
    waiting = splitMarks(inlineText(part.inline)).marks;
  }
  flush();
  return scene;
}

/** Text of several blocks in one line of a footnote, with breaks between. */
function noteText(blocks: Block[]): Inline[] {
  const lines: Inline[][] = [];
  const walk = (list: Block[], lead = "") => {
    for (const block of list) {
      if ("inline" in block)
        lines.push([...(lead ? [{ text: lead }] : []), ...block.inline]);
      else if (block.type === "quote") walk(block.blocks);
      else if (block.type === "code") lines.push([{ text: block.text }]);
      else if (block.type === "list")
        for (const [i, item] of block.items.entries())
          walk(item, block.ordered ? block.start + i + ". " : "– ");
      else if (block.type === "table")
        for (const row of block.rows) for (const cell of row) walk(cell.blocks);
      lead = "";
    }
  };
  walk(placeMarks(blocks, () => undefined));
  const out: Inline[] = [];
  for (const line of lines.filter((x) => x.length)) {
    if (out.length) out.push({ br: true });
    append(
      out,
      // A note can't hold another one.
      line.filter((part) => !isNote(part)),
    );
  }
  return out;
}
/** The words of several blocks, for places that hold no formatting. */
export const blocksText = (blocks: Block[]) => inlineText(noteText(blocks));
/** How much text may be repeated because a note is referred to twice. */
const mostCopied = 500_000;
/** The footnotes of a document, by the key of the mark in its text. */
export function footnotes(left: Tally<Left>) {
  const texts = new Map<string, Block[]>(),
    used = new Set<string>();
  let copied = 0;
  return {
    set: (key: string, blocks: Block[]) => void texts.set(key, blocks),
    has: (key: string) => texts.has(key),
    /** The note for one place. A second place gets a copy of its own. */
    take(key: string): Inline | undefined {
      const blocks = texts.get(key);
      if (!blocks) return;
      const note = noteText(blocks);
      if (used.has(key)) copied += inlineText(note).length;
      if (!note.length) return;
      if (copied > mostCopied) {
        left.add("note");
        return;
      }
      used.add(key);
      return { note, id: id() };
    },
    /** The words of notes that no place in the text refers to. */
    unused: () =>
      [...texts].flatMap(([key, blocks]) => {
        const text = used.has(key) ? "" : blocksText(blocks);
        return text ? [text] : [];
      }),
  };
}
