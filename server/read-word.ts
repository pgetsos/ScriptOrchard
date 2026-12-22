import mammoth from "mammoth";
import { zipSync } from "fflate";
import {
  append,
  cleanText,
  fromHtml,
  inlineText,
  toHtml,
  type Block,
  type Heading,
} from "../shared/doc.ts";
import { forgetNames } from "../shared/imports.ts";
import { blank, newAct, newChapter, newScene } from "../shared/model.ts";
import { scanHtml } from "../shared/text.ts";
import { unzip } from "./unzip.ts";

// Marks for what HTML has no element for. No document can hold these tags, as
// its text is escaped, and the character is taken out of the text first.
const noteMark = "\ufdd0";
const styles = [
  "p.Title => nwtitle:fresh",
  "p[style-name='Title'] => nwtitle:fresh",
  "p.Subtitle => nwauthor:fresh",
  "p[style-name='Subtitle'] => nwauthor:fresh",
  "p.SceneBreak => nwbreak:fresh",
  "p.Quote => blockquote > p:fresh",
  "p[style-name='Quote'] => blockquote > p:fresh",
  "p[style-name='Intense Quote'] => blockquote > p:fresh",
  // Title pages and contents that an export added.
  "p.FrontMatter => !",
  "p.FrontMatterHeading => !",
  "p.HalfTitle => !",
  "p.ChapterNumber => !",
  ...[1, 2, 3].flatMap((n) => [
    `p.TOC${n} => !`,
    `p[style-name='toc ${n}'] => !`,
    `p[style-name='TOC ${n}'] => !`,
  ]),
  "p[style-name='TOC Heading'] => !",
  "p[style-name='nw center'] => p[align='center']:fresh",
  "p[style-name='nw right'] => p[align='right']:fresh",
  "u => u",
  "highlight => mark",
];
const sides: Record<string, string> = {
  center: "nw center",
  right: "nw right",
  end: "nw right",
};
const special =
  /^(?:title|subtitle|toc|scenebreak|frontmatter|halftitle|chapternumber)/i;
/**
 * The heading level of each paragraph style. A style such as "Chapter Title"
 * is a heading if it has an outline level, or is based on a style with one.
 */
function headingStyles(xml = "") {
  const found = new Map<string, { base?: string; level?: number }>();
  for (const part of xml.split("<w:style ").slice(1)) {
    const own = part.split("</w:style>", 1)[0];
    const id = /w:styleId="([^"]*)"/.exec(own)?.[1];
    if (!id || !own.includes('w:type="paragraph"')) continue;
    const level = /<w:outlineLvl w:val="(\d)"/.exec(own)?.[1];
    found.set(id, {
      base: /<w:basedOn w:val="([^"]*)"/.exec(own)?.[1],
      ...(level ? { level: Number(level) + 1 } : {}),
    });
  }
  const levels = new Map<string, number>();
  for (const id of found.keys()) {
    let style = found.get(id);
    // A style can't be based on itself, but a damaged file can say so.
    for (let n = 0; style && !style.level && n < 20; n++)
      style = found.get(style.base ?? "");
    if (style?.level && style.level < 7 && !special.test(id))
      levels.set(id, style.level);
  }
  return levels;
}
/** Names headings, and plain paragraphs in the middle or on the right. */
function named(element: any, levels: Map<string, number>): any {
  if (!element?.children) return element;
  const children = element.children.map((x: any) => named(x, levels));
  let styleName: string | undefined;
  if (element.type === "paragraph") {
    const own = [element.styleId ?? "", element.styleName ?? ""];
    const level = levels.get(own[0]);
    if (level) styleName = "heading " + level;
    else if (
      !element.numbering &&
      Object.hasOwn(sides, element.alignment ?? "") &&
      !own.some((x) => special.test(x) || /^heading/i.test(x))
    )
      styleName = sides[element.alignment];
  }
  return {
    ...element,
    children,
    ...(styleName ? { styleId: null, styleName } : {}),
  };
}

type Notes = Map<string, { label: string; blocks: Block[] }>;
/**
 * Takes the footnotes from the end of the document. Each place that refers to
 * one keeps its number, followed by a mark that says which note it is.
 */
function takeNotes(html: string) {
  const notes: Notes = new Map();
  const at = /<ol><li id="nw(?:foot|end)note-/.exec(html)?.index ?? html.length;
  const text = html
    .slice(0, at)
    .replace(
      /<sup><a href="#nw(footnote|endnote)-([^"]{1,20})" id="[^"]{1,40}">(\[\d+\])<\/a><\/sup>/g,
      (_all, kind: string, id: string, label: string) => {
        notes.set(kind + id, { label, blocks: [] });
        return "<sup>" + label + "</sup>" + noteMark + kind + id + noteMark;
      },
    );
  const parts = html
    .slice(at)
    .split(/<li id="nw(footnote|endnote)-([^"]{1,20})">/);
  for (let i = 1; i < parts.length; i += 3) {
    const note = notes.get(parts[i] + parts[i + 1]);
    if (note)
      note.blocks = fromHtml(
        parts[i + 2].replace(/ ?<a href="#nw[^"]{1,40}">↑<\/a>/g, ""),
      );
  }
  return { text, notes };
}
const mark = noteMark + "([a-z0-9-]+)" + noteMark;
const markedNote = new RegExp(mark, "gi"),
  /** A note in a title goes with its number. */
  numbered = new RegExp("(?:\\[\\d+\\])?" + mark, "gi"),
  /** A paragraph that only carries the notes of a title. */
  loose = new RegExp("<p>((?:" + mark.replace("(", "(?:") + ")+)</p>", "gi");

type Part =
  | Block
  | { type: "title"; text: string }
  | { type: "author"; text: string }
  | { type: "divider"; text: string };
/** The document in order, with the paragraphs that have a meaning of their own. */
function partsOf(html: string) {
  const parts: Part[] = [];
  let from = 0,
    inside = 0;
  scanHtml(
    html,
    () => {},
    (name, closing, source, at) => {
      if (name !== "nwtitle" && name !== "nwauthor" && name !== "nwbreak")
        return;
      if (!closing) {
        append(parts, fromHtml(html.slice(from, at)));
        inside = from = at + source.length;
        return;
      }
      const text = plain(fromHtml(html.slice(inside, at)));
      parts.push({
        type:
          name === "nwtitle"
            ? "title"
            : name === "nwauthor"
              ? "author"
              : "divider",
        text,
      });
      from = at + source.length;
    },
  );
  append(parts, fromHtml(html.slice(from)));
  return parts;
}
const plain = (blocks: Block[]) =>
  oneLine(
    blocks
      .map((b) =>
        b.type === "paragraph" || b.type === "heading"
          ? inlineText(b.inline, " ")
          : "",
      )
      .join(" "),
  );
const oneLine = (text: string) =>
  text.replace(numbered, "").replace(/\s+/g, " ").trim();
const isHeading = (part: Part): part is Heading => part.type === "heading";

type Role = "title" | "act" | "chapter" | "scene";
/**
 * What the heading levels of this document stand for. Most people write a book
 * with Heading 1 for its chapters, others keep that for the parts.
 */
function rolesOf(parts: Part[]): Partial<Record<number, Role>> {
  const count = [0, 0, 0, 0, 0, 0, 0];
  for (const part of parts) if (isHeading(part)) count[part.level]++;
  if (count[1] && count[2]) {
    // A single heading at the top, and no title, is the name of the book.
    const named =
      count[1] === 1 &&
      count[2] > 1 &&
      isHeading(parts[0]) &&
      parts[0].level === 1;
    return { 1: named ? "title" : "act", 2: "chapter", 3: "scene" };
  }
  return { [count[1] ? 1 : 2]: "chapter", 3: "scene" };
}

export async function fromWord(buffer: Buffer) {
  // Mammoth decompresses without a limit, so it gets a fresh archive holding
  // only the text parts already read within one. Images are not imported.
  const files = unzip(buffer, {
    wanted: (name) => /\.(xml|rels)$/i.test(name),
    maxBytes: 40_000_000,
    maxFiles: 5000,
  });
  if (!files.has("word/document.xml")) throw Error("Missing Word content");
  const levels = headingStyles(files.get("word/styles.xml")?.toString());
  const checked = zipSync(Object.fromEntries(files), { level: 0 });
  const result = await mammoth.convertToHtml(
    { buffer: Buffer.from(checked) },
    {
      styleMap: styles,
      includeEmbeddedStyleMap: false,
      idPrefix: "nw",
      transformDocument: (document) => named(document, levels),
      convertImage: mammoth.images.imgElement(async () => ({ src: "" })),
    },
  );
  const { text, notes } = takeNotes(result.value.replaceAll(noteMark, ""));
  const parts = partsOf(text);
  const roles = rolesOf(parts);
  // Our own files mark the breaks between scenes. In others, a line such as
  // "***" is one.
  const exported = parts.some((part) => part.type === "divider");

  const p = blank();
  let act = p.acts[0],
    chapter = act.chapters[0],
    scene = chapter.scenes[0],
    body: Block[] = [],
    titled = false,
    signed = false;
  // What the current act, chapter and scene already hold.
  let actUsed = false,
    chapterUsed = false,
    sceneUsed = false,
    divided = false;
  function flush() {
    if (!body.length) return;
    const used = new Set<string>();
    const html = toHtml(body)
      .replace(loose, "$1")
      .replace(markedNote, (_all, key: string) => {
        used.add(key);
        return "";
      });
    const below = [...used].flatMap((key) => {
      const note = notes.get(key);
      if (!note) return [];
      // A second reference to a note shows its number only.
      notes.delete(key);
      const { label, blocks } = note;
      const [first, ...rest] = blocks;
      const start = { text: label + " " };
      return first?.type === "paragraph"
        ? [{ ...first, inline: [start, ...first.inline] }, ...rest]
        : [{ type: "paragraph" as const, inline: [start] }, ...blocks];
    });
    scene.body = html + toHtml(below);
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
    body.push(block);
    sceneUsed = true;
  }
  for (const part of parts) {
    if (part.type === "divider" || (part.type === "break" && !exported)) {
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
    const role = isHeading(part) ? roles[part.level] : undefined;
    if (!isHeading(part) || !role) {
      // Headings inside a scene are exported three levels deeper.
      write(
        isHeading(part) && part.level > 3
          ? { ...part, level: part.level - 3 }
          : part,
      );
      continue;
    }
    const title = oneLine(inlineText(part.inline, " "));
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
    // A note on a heading goes below the text that follows.
    const marks = inlineText(part.inline).match(markedNote);
    if (marks) write({ type: "paragraph", inline: [{ text: marks.join("") }] });
  }
  flush();
  return forgetNames(p);
}
