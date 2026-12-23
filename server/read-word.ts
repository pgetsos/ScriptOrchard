import mammoth from "mammoth";
import { zipSync } from "fflate";
import {
  append,
  fromHtml,
  inlineText,
  type Block,
  type Image,
} from "../shared/doc.ts";
import {
  forgetNames,
  tally,
  type HeadingChoice,
  type Left,
  type Moved,
  type Reading,
  type Tally,
} from "../shared/imports.ts";
import { blank, id, outline, type Scene } from "../shared/model.ts";
import { finder } from "../shared/reader.ts";
import { decodeEntities, scanHtml } from "../shared/text.ts";
import { markFor, placeMarks, withoutMarks } from "../shared/marks.ts";
import {
  footnotes,
  oneLine,
  rolesOf,
  sortBook,
  type Part,
} from "./imports/book.ts";
import { album, mapPictures } from "./imports/pictures.ts";
import { unzip } from "./unzip.ts";

// Names for what HTML has no element for. No document can hold these tags, as
// its text is escaped.
const styles = [
  "p.Title => nwtitle:fresh",
  "p[style-name='Title'] => nwtitle:fresh",
  "p.Subtitle => nwauthor:fresh",
  "p[style-name='Subtitle'] => nwauthor:fresh",
  "p.SceneBreak => nwbreak:fresh",
  "p.Caption => nwcaption:fresh",
  "p[style-name='caption'] => nwcaption:fresh",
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
  /^(?:title|subtitle|toc|scenebreak|frontmatter|caption|halftitle|chapternumber)/i;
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
/**
 * Names headings, and plain paragraphs in the middle or on the right. Leaves a
 * mark where a comment belongs.
 */
function named(element: any, levels: Map<string, number>): any {
  if (element?.type === "text")
    return { ...element, value: withoutMarks(element.value) };
  if (element?.type === "commentReference")
    return { type: "text", value: markFor("comment" + element.commentId) };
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

/** Takes the footnotes from the end of the document, and marks their places. */
function takeNotes(html: string, left: Tally<Left>) {
  const notes = footnotes(left);
  const at = /<ol><li id="nw(?:foot|end)note-/.exec(html)?.index ?? html.length;
  const text = html
    .slice(0, at)
    .replace(
      /<sup><a href="#nw(footnote|endnote)-([^"]{1,20})" id="[^"]{1,40}">\[\d+\]<\/a><\/sup>/g,
      (_all, kind: string, id: string) => markFor(kind + id),
    );
  const parts = html
    .slice(at)
    .split(/<li id="nw(footnote|endnote)-([^"]{1,20})">/);
  for (let i = 1; i < parts.length; i += 3)
    notes.set(
      parts[i] + parts[i + 1],
      fromHtml(parts[i + 2].replace(/ ?<a href="#nw[^"]{1,40}">↑<\/a>/g, "")),
    );
  return { text, notes };
}

type Comment = NonNullable<Scene["comments"]>[number];
/** The words of a part of the document. */
const wordsOf = (element: any): string =>
  element.type === "text"
    ? element.value
    : element.type === "tab"
      ? "\t"
      : element.type === "break"
        ? "\n"
        : (element.children ?? []).map(wordsOf).join("") +
          (element.type === "paragraph" ? "\n" : "");
/** The words between the tags of a part of the file. */
const textOf = (xml: string) =>
  decodeEntities(
    [...xml.matchAll(/<w:t(?: [^<>]{0,60})?>([^<]*)</g)]
      .map((m) => m[1])
      .join(""),
  );
/** What a comment is about, one line for each paragraph. */
function quoteOf(xml: string, key: string) {
  const start = xml.indexOf(`<w:commentRangeStart w:id="${key}"/>`),
    end = xml.indexOf(`<w:commentRangeEnd w:id="${key}"/>`, start);
  if (start < 0 || end < 0) return "";
  return xml
    .slice(start, Math.min(end, start + 20_000))
    .split("</w:p>")
    .map(textOf)
    .filter((line) => line.trim())
    .join("\n")
    .slice(0, 300);
}
/** A passage can run over a heading or into the next scene, which cuts it. */
function shorten(scene: Scene) {
  const holds = finder(scene);
  for (const note of scene.comments ?? []) {
    const lines = note.quote.split("\n");
    if (lines.length > 1 && !holds(note.quote))
      note.quote = lines.find(holds) ?? lines[0];
  }
}

/** The width of each picture as a percentage of the text's, in order. */
function widths(xml: string) {
  const last = (pattern: RegExp) =>
    Number(xml.slice(-20_000).match(pattern)?.[1]) || 0;
  // Pages are measured in twentieths of a point, pictures in 914,400ths of an
  // inch.
  const page =
    (last(/<w:pgSz [^>]{0,200}?w:w="(\d{1,6})"/) || 11906) -
    (last(/<w:pgMar [^>]{0,300}?w:left="(\d{1,6})"/) || 1440) -
    (last(/<w:pgMar [^>]{0,300}?w:right="(\d{1,6})"/) || 1440);
  return xml
    .split("<wp:extent ")
    .slice(1)
    .filter((part) => part.slice(0, 5000).includes("<a:blip "))
    .map((part) => {
      const width = Number(/cx="(\d{1,10})"/.exec(part.slice(0, 80))?.[1]);
      return Math.min(100, (width / 635 / Math.max(1440, page)) * 100);
    });
}

const times = (text: string, part: string) => text.split(part).length - 1;
/** Counts what the document holds and a project has no place for. */
function leftOver(files: Map<string, Buffer>, left: Tally<Left>) {
  const xml = files.get("word/document.xml")!.toString();
  left.add("equation", times(xml, "<m:oMath>") + times(xml, "<m:oMath "));
  left.add(
    "object",
    times(xml, "<w:object") +
      times(xml, "<c:chart ") +
      times(xml, "<dgm:relIds"),
  );
  left.add("deletion", times(xml, "<w:del "));
  for (const [name, part] of files)
    // A page number alone is no loss.
    if (
      /^word\/(?:header|footer)\d*\.xml$/.test(name) &&
      /\p{L}/u.test(textOf(part.toString()))
    )
      left.add("margin");
}
/** The pictures of a document, unless they are too large together. */
function picturesOf(buffer: Buffer) {
  try {
    return unzip(buffer, {
      wanted: (name) => /^word\/media\/.*\.(?:png|jpe?g|webp)$/i.test(name),
      maxBytes: 64_000_000,
      maxFiles: 5000,
    });
  } catch {
    return new Map<string, Buffer>();
  }
}

const own: Record<string, "title" | "author" | "divider" | "caption"> = {
  nwtitle: "title",
  nwauthor: "author",
  nwbreak: "divider",
  nwcaption: "caption",
};
/** The document in order, with the paragraphs that have a meaning of their own. */
function partsOf(html: string) {
  const parts: Part[] = [];
  let from = 0,
    inside = 0;
  scanHtml(
    html,
    () => {},
    (name, closing, source, at) => {
      if (!Object.hasOwn(own, name)) return;
      if (!closing) {
        append(parts, fromHtml(html.slice(from, at)));
        inside = from = at + source.length;
        return;
      }
      const blocks = fromHtml(html.slice(inside, at)),
        [first] = blocks;
      if (own[name] !== "caption")
        parts.push({ type: own[name], text: plain(blocks) });
      else if (first && "inline" in first)
        parts.push({ type: "caption", inline: first.inline });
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
export const fromWord = async (buffer: Buffer) =>
  (await readWord(buffer)).project;
export async function readWord(
  buffer: Buffer,
  wanted?: HeadingChoice,
): Promise<Reading> {
  // Mammoth decompresses without a limit, so it gets a fresh archive holding
  // only the parts already read within one.
  const files = unzip(buffer, {
    wanted: (name) => /\.(xml|rels)$/i.test(name),
    maxBytes: 40_000_000,
    maxFiles: 5000,
  });
  if (!files.has("word/document.xml")) throw Error("Missing Word content");
  for (const [name, data] of picturesOf(buffer)) files.set(name, data);
  const levels = headingStyles(files.get("word/styles.xml")?.toString());
  const checked = zipSync(Object.fromEntries(files), { level: 0 });
  const xml = files.get("word/document.xml")!.toString();
  const comments = new Map<string, Comment>(),
    moved = tally<Moved>();
  const left = tally<Left>(),
    pictures = album(left),
    shown: (Image | undefined)[] = [],
    sizes = widths(xml);
  let found = 0;
  const result = await mammoth.convertToHtml(
    { buffer: Buffer.from(checked) },
    {
      styleMap: styles,
      includeEmbeddedStyleMap: false,
      idPrefix: "nw",
      transformDocument(document) {
        for (const x of document.comments ?? [])
          comments.set("comment" + x.commentId, {
            id: id(),
            quote: quoteOf(xml, x.commentId),
            body: withoutMarks(x.body.map(wordsOf).join("")).trim(),
            author: x.authorName || x.authorInitials || "Word",
            from: 0,
            resolved: false,
          });
        return named(document, levels);
      },
      convertImage: mammoth.images.imgElement(async (image: any) => {
        const n = found++;
        let data = Buffer.alloc(0);
        try {
          data = await image.readAsBuffer();
        } catch {
          // It is of a kind no browser shows, or not in the file.
        }
        const title =
          image.altText || String(image.contentType).replace("image/", "");
        shown[n] = pictures.add(data, title);
        return { src: "picture:" + n };
      }),
    },
  );
  const { text, notes } = takeNotes(result.value, left);
  // Pictures in notes, headers and drawings can make the lists differ.
  const sized = sizes.length === found;
  const picture = ({ src, alt, caption }: Image) => {
    const n = Number(src.replace("picture:", "")),
      image = shown[n];
    if (!image) return;
    const percent = Math.round(sizes[n]);
    return {
      ...image,
      ...(sized && percent >= 10 ? { percent } : {}),
      ...(alt ? { alt } : {}),
      ...(caption ? { caption } : {}),
    };
  };
  const parts = partsOf(text);
  const { roles, headings } = rolesOf(parts, wanted);

  const p = blank();
  const last = sortBook(p, parts, {
    roles,
    // Our own files mark the breaks between scenes. In others, a line such as
    // "***" is one.
    breaks: !parts.some((part) => part.type === "divider"),
    finish(blocks, scene) {
      const text = placeMarks(mapPictures(blocks, picture), (key, from) => {
        const comment = comments.get(key);
        if (comment?.body) (scene.comments ??= []).push({ ...comment, from });
        comments.delete(key);
        return notes.take(key);
      });
      moved.add("comment", scene.comments?.length ?? 0);
      return text;
    },
  });
  for (const { scene } of outline(p)) shorten(scene);
  // Comments that the text doesn't refer to still are somebody's words.
  const loose = [...comments.values()].filter((x) => x.body);
  if (loose.length) (last.comments ??= []).push(...loose);
  moved.add("comment", loose.length);
  const media = pictures.list(p);
  leftOver(files, left);
  return {
    project: forgetNames(p),
    media,
    left: left.list(),
    moved: moved.list(),
    ...(headings ? { headings } : {}),
  };
}
