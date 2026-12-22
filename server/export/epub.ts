import { strToU8, zipSync, type Zippable } from "fflate";
import {
  escapeXml,
  inlineHtml,
  inlineText,
  pictureId,
  type Block,
  type Image,
  type Inline,
  type Note,
} from "../../shared/doc.ts";
import type { BookPreview } from "../../shared/exports.ts";
import type { BookChapter } from "../../shared/scenes.ts";
import {
  afterStory,
  chapterHead,
  printed,
  sceneMark,
  webLinks,
  type Edition,
} from "./edition.ts";
import { readsRtl } from "./language.ts";
import type { Picture } from "./pictures.ts";

// EPUB 3.3, https://www.w3.org/TR/epub-33/

const css = `body { margin: 0 5%; line-height: 1.5; }
h1, h2, h3, h4, h5, h6 { line-height: 1.25; text-align: center; font-weight: normal; break-after: avoid; page-break-after: avoid; }
h1 { font-size: 1.6em; margin: 3em 0 2em; }
h2 { font-size: 1.25em; margin: 2em 0 1em; }
h3, h4, h5, h6 { font-size: 1.1em; margin: 1.5em 0 0.75em; }
p { margin: 0; text-indent: 1.5em; widows: 2; orphans: 2; }
p.first, li p, td p, th p, blockquote p, .page p { text-indent: 0; }
hr { border: 0; border-top: 1px solid; width: 20%; margin: 1.5em auto; }
blockquote { margin: 1em 2em; }
blockquote p + p, li p + p { margin-top: 0.5em; }
ul, ol { margin: 1em 0; }
table { border-collapse: collapse; margin: 1em auto; }
td, th { border: 1px solid; padding: 0.3em 0.6em; vertical-align: top; }
pre { margin: 1em 0; white-space: pre-wrap; font-size: 0.9em; }
mark { background: #fff3a3; color: #000; }
figure { margin: 1em 0; text-align: center; break-inside: avoid; page-break-inside: avoid; }
figure img { max-width: 100%; max-height: 90vh; object-fit: contain; }
figcaption { font-size: 0.9em; margin-top: 0.5em; }
sup { line-height: 0; font-size: 0.75em; }
a.ref, aside a.back { text-decoration: none; }
.notes { margin-top: 2em; border-top: 1px solid; padding-top: 0.5em; font-size: 0.9em; }
.notes aside { margin: 0.4em 0; }
.page { text-align: center; margin-top: 20%; }
.page h1 { margin: 0 0 1em; }
.author { font-size: 1.2em; }
.half { font-size: 1.3em; }
.number { text-align: center; text-indent: 0; margin: 4em 0 0; }
.number + h1 { margin-top: 0.4em; }
p.break { text-align: center; text-indent: 0; margin: 1em 0; }
hr.space { border: 0; margin: 1.5em 0; }
.after p { text-indent: 0; margin-bottom: 0.75em; }
.small { font-size: 0.85em; text-align: left; }
.cover { margin: 0; text-align: center; }
.cover img { max-width: 100%; max-height: 100%; }
nav ol { list-style: none; padding: 0; margin: 0; }
nav ol ol { padding: 0 1.5em; }
nav li { margin: 0.4em 0; }
nav a { text-decoration: none; color: inherit; }
`;

/** The style sheet, with the headings the writer chose. */
function styleSheet({ options: { heading }, rtl }: Edition) {
  if (heading === "left")
    return (
      css +
      `.chapter > h1 { text-align: ${rtl ? "right" : "left"}; font-weight: bold; }\n`
    );
  if (heading === "capitals")
    return css + ".chapter > h1 { text-transform: uppercase; }\n";
  return css;
}
/** What stands between two scenes. */
function breakMark(e: Edition) {
  if (e.options.mark === "standard") return "<hr/>\n";
  const sign = sceneMark(e);
  return sign === "line"
    ? "<hr/>\n"
    : sign === "space"
      ? '<hr class="space"/>\n'
      : `<p class="break" role="separator">${sign}</p>\n`;
}

type Setting = {
  e: Edition;
  /** The level of the headings above. */
  depth: number;
  /** The footnotes of the chapter so far. */
  notes: Note[];
  shelf: Shelf;
};
/** The pictures of a book. */
type Shelf = {
  /** Puts a picture into the book. Returns the name of its file. */
  add: (id: string, picture: Picture) => string;
  /** Whether each of them has a description, or none is needed. */
  described: boolean;
  used: boolean;
};
const direction = (text: string, rtl: boolean) =>
  readsRtl(text, rtl) === rtl ? "" : ` dir="${rtl ? "ltr" : "rtl"}"`;
/**
 * A line with links to its notes. Reading programs that know notes show them
 * in a window of their own, the others jump to the end of the chapter.
 */
const line = (inline: Inline[], { notes }: Pick<Setting, "notes">) =>
  inlineHtml(webLinks(inline), (note) => {
    notes.push(note);
    const { n } = note;
    return `<sup><a class="ref" epub:type="noteref" role="doc-noteref" id="ref${n}" href="#note${n}">${n}</a></sup>`;
  });
function figure(image: Image, set: Setting) {
  const { percent = 100, align = "center", alt, caption } = image;
  const { shelf } = set;
  const name = shelf.add(pictureId(image.src)!, set.e.picture(image)!);
  shelf.used = true;
  if (alt === undefined) shelf.described = false;
  const words = caption ? inlineText(caption) : "";
  return (
    `<figure${align === "center" ? "" : ` style="text-align: ${align}"`}>` +
    `<img src="${name}"${alt === undefined ? "" : ` alt="${escapeXml(alt)}"`} style="width: ${percent}%"/>` +
    (caption && words.trim()
      ? `<figcaption${direction(words, set.e.rtl)}>${line(caption, set)}</figcaption>`
      : "") +
    "</figure>\n"
  );
}
/** The blocks of a scene as XHTML. */
function content(blocks: Block[], set: Setting): string {
  const { rtl } = set.e,
    { depth } = set;
  let first = true;
  return blocks
    .map((b) => {
      const opens = first;
      first = b.type === "heading" || b.type === "break";
      const attributes = (text: string, name = "") => {
        if (b.type !== "paragraph" && b.type !== "heading") return "";
        return (
          (name ? ` class="${name}"` : "") +
          (b.align && b.align !== "left"
            ? ` style="text-align: ${b.align}"`
            : "") +
          direction(text, rtl) +
          (b.lang
            ? ` lang="${escapeXml(b.lang)}" xml:lang="${escapeXml(b.lang)}"`
            : "")
        );
      };
      switch (b.type) {
        case "paragraph": {
          // Centred and right-aligned lines look wrong with an indent.
          const flat =
            opens || b.align === "center" || b.align === "right" ? "first" : "";
          return `<p${attributes(inlineText(b.inline), flat)}>${line(b.inline, set)}</p>\n`;
        }
        case "heading": {
          const tag = "h" + Math.min(6, depth + b.level);
          return `<${tag}${attributes(inlineText(b.inline))}>${line(b.inline, set)}</${tag}>\n`;
        }
        case "list": {
          const tag = b.ordered ? "ol" : "ul";
          return (
            `<${tag}${b.ordered && b.start !== 1 ? ` start="${b.start}"` : ""}>` +
            b.items.map((item) => `<li>${content(item, set)}</li>`).join("") +
            `</${tag}>\n`
          );
        }
        case "quote":
          return `<blockquote>${content(b.blocks, set)}</blockquote>\n`;
        case "table":
          return (
            "<table><tbody>" +
            b.rows
              .map(
                (row) =>
                  "<tr>" +
                  row
                    .map((cell) => {
                      const tag = cell.header ? "th" : "td";
                      return (
                        `<${tag}` +
                        (cell.colspan > 1 ? ` colspan="${cell.colspan}"` : "") +
                        (cell.rowspan > 1 ? ` rowspan="${cell.rowspan}"` : "") +
                        `>${content(cell.blocks, set)}</${tag}>`
                      );
                    })
                    .join("") +
                  "</tr>",
              )
              .join("") +
            "</tbody></table>\n"
          );
        case "code":
          return `<pre><code>${escapeXml(b.text)}</code></pre>\n`;
        case "break":
          return breakMark(set.e);
        case "image":
          return figure(b, set);
      }
    })
    .join("");
}

function footnotes(notes: Note[], rtl: boolean) {
  if (!notes.length) return "";
  const list = notes.map(
    ({ note, n }) =>
      `<aside epub:type="footnote" role="doc-footnote" id="note${n}"><p class="first"${direction(inlineText(note), rtl)}>` +
      `<a class="back" role="doc-backlink" href="#ref${n}">${n}.</a> ${inlineHtml(webLinks(note))}</p></aside>\n`,
  );
  return `<div class="notes">\n${list.join("")}</div>\n`;
}
function chapterBody(chapter: BookChapter, e: Edition, shelf: Shelf) {
  const { number } = chapterHead(chapter, e);
  let body =
    (number ? `<p class="number">${escapeXml(number)}</p>\n` : "") +
    `<h1 id="title">${escapeXml(chapter.name)}</h1>\n`;
  const set = { e, shelf, depth: e.options.titles ? 2 : 1, notes: [] };
  for (const [i, { title, blocks }] of printed(chapter, e).entries()) {
    if (title) body += `<h2>${escapeXml(title)}</h2>\n`;
    else if (i) body += breakMark(e);
    body += content(blocks, set);
  }
  return body + footnotes(set.notes, e.rtl);
}

const digits = (isbn = "") => {
  const value = isbn.replace(/[\s-]|^isbn:?/gi, "").toUpperCase();
  return /^(?:\d{13}|\d{9}[\dX])$/.test(value) ? value : "";
};

/** Everything in the file, and its pages in reading order. */
function epubParts(e: Edition) {
  const documents: BookPreview["documents"] = [];
  const files: Zippable = {
    mimetype: [strToU8("application/epub+zip"), { level: 0 }],
  };
  const put = (name: string, text: string) =>
    (files[name] = strToU8('<?xml version="1.0" encoding="UTF-8"?>\n' + text));
  put(
    "META-INF/container.xml",
    '<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="package.opf" media-type="application/oebps-package+xml"/></rootfiles></container>',
  );
  files["style.css"] = strToU8(styleSheet(e));
  const language = escapeXml(e.language),
    title = escapeXml(e.title),
    reading = e.rtl ? ' dir="rtl"' : "";
  const manifest = [
    '<item id="style" href="style.css" media-type="text/css"/>',
  ];
  const spine: string[] = [];
  const shelf: Shelf = { add: addPicture, described: true, used: false };
  function addPicture(id: string, { data, extension, mime }: Picture) {
    const name = `images/${id}.${extension}`;
    if (!files[name]) {
      // Pictures are packed already. Trying again only takes time.
      files[name] = [data, { level: 0 }];
      manifest.push(
        `<item id="image-${id}" href="${name}" media-type="${mime}"/>`,
      );
    }
    return name;
  }
  /** Adds a page to the book, in reading order. */
  const page = (id: string, heading: string, body: string, properties = "") => {
    documents.push({ id, body });
    put(
      id + ".xhtml",
      `<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" lang="${language}" xml:lang="${language}"${reading}>
<head><title>${heading}</title><link rel="stylesheet" type="text/css" href="style.css"/></head>
<body>
${body}
</body>
</html>
`,
    );
    manifest.push(
      `<item id="${id}" href="${id}.xhtml" media-type="application/xhtml+xml"${properties ? ` properties="${properties}"` : ""}/>`,
    );
  };
  const read = (id: string, more = "") =>
    spine.push(`<itemref idref="${id}"${more}/>`);
  const paragraphs = (list: string[]) =>
    list.map((line) => `<p>${escapeXml(line) || "&#160;"}</p>`).join("");
  const section = (type: string, role: string, body: string, name = "") =>
    `<section epub:type="${type}"${role ? ` role="${role}"` : ""}${name ? ` class="${name}"` : ""}${body.includes('id="title"') ? ' aria-labelledby="title"' : ""}>\n${body}</section>`;

  const landmarks: string[] = [];
  if (e.cover) {
    const name = "cover-image." + e.cover.extension;
    files[name] = [e.cover.data, { level: 0 }];
    manifest.push(
      `<item id="cover-image" href="${name}" media-type="${e.cover.mime}" properties="cover-image"/>`,
    );
    page(
      "cover",
      title,
      section(
        "cover",
        "",
        `<div class="cover"><img src="${name}" alt="${title}"/></div>\n`,
      ),
    );
    read("cover");
    landmarks.push(
      '<li><a epub:type="cover" href="cover.xhtml">' + title + "</a></li>",
    );
  }
  /** A page before the story. */
  const front = (id: string, type: string, role: string, body: string) => {
    page(id, title, section(type, role, body + "\n", "page"));
    read(id);
  };
  const { options, pages } = e;
  if (options.halfTitle)
    front("half-title", "halftitlepage", "", `<p class="half">${title}</p>`);
  if (options.titlePage)
    front(
      "title",
      "titlepage",
      "",
      `<h1 id="title">${title}</h1>` +
        (e.author ? `\n<p class="author">${escapeXml(e.author)}</p>` : ""),
    );
  if (pages.copyright.length)
    front(
      "copyright",
      "copyright-page",
      "",
      `<div class="small">${paragraphs(pages.copyright)}</div>`,
    );
  if (pages.dedication.length)
    front(
      "dedication",
      "dedication",
      "doc-dedication",
      paragraphs(pages.dedication),
    );
  if (pages.epigraph.length)
    front("epigraph", "epigraph", "doc-epigraph", paragraphs(pages.epigraph));

  const contents = escapeXml(e.words.contents);
  read("nav", e.options.contents ? "" : ' linear="no"');
  let toc = "",
    start = "";
  for (const [i, act] of e.acts.entries()) {
    let chapters = "";
    const actId = "a" + (i + 1);
    if (act.name) {
      const name = escapeXml(act.name);
      page(
        actId,
        name,
        section("part", "doc-part", `<h1 id="title">${name}</h1>\n`, "page"),
      );
      read(actId);
      start ||= actId;
    }
    for (const chapter of act.chapters) {
      const id = "c" + chapter.n,
        name = escapeXml(chapter.name);
      page(
        id,
        name,
        section(
          "chapter",
          "doc-chapter",
          chapterBody(chapter, e, shelf),
          "chapter",
        ),
      );
      read(id);
      start ||= id;
      chapters += `<li><a href="${id}.xhtml">${name}</a></li>\n`;
    }
    toc += act.name
      ? `<li><a href="${actId}.xhtml">${escapeXml(act.name)}</a>\n<ol>\n${chapters}</ol></li>\n`
      : chapters;
  }
  for (const { id, name, text } of afterStory(e)) {
    const [type, role] =
      id === "acknowledgements"
        ? ["acknowledgments", "doc-acknowledgments"]
        : ["backmatter", ""];
    const words = escapeXml(name),
      body = `<h1 id="title">${words}</h1>\n`;
    page(
      id,
      words,
      section(
        type,
        role,
        body + `<div class="after">${paragraphs(text)}</div>\n`,
        "chapter",
      ),
    );
    read(id);
    toc += `<li><a href="${id}.xhtml">${words}</a></li>\n`;
  }
  landmarks.push(
    `<li><a epub:type="toc" href="nav.xhtml">${contents}</a></li>`,
    `<li><a epub:type="bodymatter" href="${start}.xhtml">${title}</a></li>`,
  );
  page(
    "nav",
    contents,
    `<nav epub:type="toc" role="doc-toc" id="toc" aria-labelledby="title"><h1 id="title">${contents}</h1>\n<ol>\n${toc}</ol></nav>\n` +
      `<nav epub:type="landmarks" hidden="hidden"><ol>${landmarks.join("")}</ol></nav>`,
    "nav",
  );

  const isbn = digits(e.publishing.isbn);
  const rights = escapeXml(pages.copyright.filter(Boolean).join(" "));
  put(
    "package.opf",
    `<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id" xml:lang="${language}"${reading}>
<metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
<dc:identifier id="id">urn:uuid:${e.id}</dc:identifier>
${isbn ? `<dc:identifier>urn:isbn:${isbn}</dc:identifier>\n` : ""}<dc:title>${title}</dc:title>
<dc:language>${language}</dc:language>
${e.author ? `<dc:creator>${escapeXml(e.author)}</dc:creator>\n` : ""}${rights ? `<dc:rights>${rights}</dc:rights>\n` : ""}<meta property="dcterms:modified">${e.date.toISOString().replace(/\.\d{3}Z/, "Z")}</meta>
<meta property="schema:accessMode">textual</meta>
${shelf.used ? '<meta property="schema:accessMode">visual</meta>\n' : ""}<meta property="schema:accessModeSufficient">${shelf.described ? "textual" : "textual,visual"}</meta>
<meta property="schema:accessibilityFeature">structuralNavigation</meta>
<meta property="schema:accessibilityFeature">tableOfContents</meta>
${shelf.used && shelf.described ? '<meta property="schema:accessibilityFeature">alternativeText</meta>\n' : ""}<meta property="schema:accessibilityHazard">none</meta>
</metadata>
<manifest>
${manifest.join("\n")}
</manifest>
<spine${e.rtl ? ' page-progression-direction="rtl"' : ""}>
${spine.join("\n")}
</spine>
</package>
`,
  );
  // The contents are written last, but may be read earlier.
  const place = (id: string) =>
    spine.findIndex((item) => item.startsWith(`<itemref idref="${id}"`));
  documents.sort((a, b) => place(a.id) - place(b.id));
  return { files, documents, css: styleSheet(e) };
}
export const epubFile = (e: Edition): Uint8Array =>
  // The same revision gives the same file, down to the last byte.
  zipSync(epubParts(e).files, { mtime: e.date });

/** The first pages of the same file. */
export function epubPreview(e: Edition): BookPreview {
  const { documents, css } = epubParts(e);
  const shown = documents.filter(
    ({ id }) => id !== "nav" || e.options.contents,
  );
  let size = 0;
  // Whole chapters, until there is enough to read.
  const first = shown.filter(({ body }) => {
    const fits = size < 60_000;
    size += body.length;
    return fits;
  });
  return {
    css,
    language: e.language,
    rtl: e.rtl,
    documents: first,
    count: shown.length,
  };
}
