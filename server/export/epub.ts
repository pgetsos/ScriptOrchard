import { strToU8, zipSync, type Zippable } from "fflate";
import {
  escapeXml,
  inlineHtml,
  inlineText,
  type Block,
} from "../../shared/doc.ts";
import type { BookChapter } from "../../shared/scenes.ts";
import { printed, webLinks, type Edition } from "./edition.ts";
import { readsRtl } from "./language.ts";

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
.page { text-align: center; margin-top: 20%; }
.page h1 { margin: 0 0 1em; }
.author { font-size: 1.2em; }
.small { font-size: 0.85em; text-align: left; }
.cover { margin: 0; text-align: center; }
.cover img { max-width: 100%; max-height: 100%; }
nav ol { list-style: none; padding: 0; margin: 0; }
nav ol ol { padding: 0 1.5em; }
nav li { margin: 0.4em 0; }
nav a { text-decoration: none; color: inherit; }
`;

/** The blocks of a scene as XHTML. `depth` is the level of its headings. */
function content(blocks: Block[], rtl: boolean, depth: number): string {
  let first = true;
  return blocks
    .map((b) => {
      const opens = first;
      first = b.type === "heading" || b.type === "break";
      const attributes = (text: string, name = "") => {
        if (b.type !== "paragraph" && b.type !== "heading") return "";
        const other = readsRtl(text, rtl) !== rtl;
        return (
          (name ? ` class="${name}"` : "") +
          (b.align && b.align !== "left"
            ? ` style="text-align: ${b.align}"`
            : "") +
          (other ? ` dir="${rtl ? "ltr" : "rtl"}"` : "") +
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
          return `<p${attributes(inlineText(b.inline), flat)}>${inlineHtml(webLinks(b.inline))}</p>\n`;
        }
        case "heading": {
          const tag = "h" + Math.min(6, depth + b.level);
          return `<${tag}${attributes(inlineText(b.inline))}>${inlineHtml(webLinks(b.inline))}</${tag}>\n`;
        }
        case "list": {
          const tag = b.ordered ? "ol" : "ul";
          return (
            `<${tag}${b.ordered && b.start !== 1 ? ` start="${b.start}"` : ""}>` +
            b.items
              .map((item) => `<li>${content(item, rtl, depth)}</li>`)
              .join("") +
            `</${tag}>\n`
          );
        }
        case "quote":
          return `<blockquote>${content(b.blocks, rtl, depth)}</blockquote>\n`;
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
                        `>${content(cell.blocks, rtl, depth)}</${tag}>`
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
          return "<hr/>\n";
        // Pictures arrive with the export builder. Their description stays.
        case "image":
          return b.alt ? `<p class="first">[${escapeXml(b.alt)}]</p>\n` : "";
      }
    })
    .join("");
}

function chapterBody(chapter: BookChapter, e: Edition) {
  let body = `<h1 id="title">${escapeXml(chapter.name)}</h1>\n`;
  for (const [i, { title, blocks }] of printed(chapter, e).entries()) {
    if (title) body += `<h2>${escapeXml(title)}</h2>\n`;
    else if (i) body += "<hr/>\n";
    body += content(blocks, e.rtl, e.options.titles ? 2 : 1);
  }
  return body;
}

const digits = (isbn = "") => {
  const value = isbn.replace(/[\s-]|^isbn:?/gi, "").toUpperCase();
  return /^(?:\d{13}|\d{9}[\dX])$/.test(value) ? value : "";
};

export function epubFile(e: Edition): Uint8Array {
  const files: Zippable = {
    mimetype: [strToU8("application/epub+zip"), { level: 0 }],
  };
  const put = (name: string, text: string) =>
    (files[name] = strToU8('<?xml version="1.0" encoding="UTF-8"?>\n' + text));
  put(
    "META-INF/container.xml",
    '<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="package.opf" media-type="application/oebps-package+xml"/></rootfiles></container>',
  );
  files["style.css"] = strToU8(css);
  const language = escapeXml(e.language),
    title = escapeXml(e.title),
    direction = e.rtl ? ' dir="rtl"' : "";
  const manifest = [
    '<item id="style" href="style.css" media-type="text/css"/>',
  ];
  const spine: string[] = [];
  /** Adds a page to the book, in reading order. */
  const page = (id: string, heading: string, body: string, properties = "") => {
    put(
      id + ".xhtml",
      `<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" lang="${language}" xml:lang="${language}"${direction}>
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
    const name =
      "cover-image" + (e.cover.mime === "image/png" ? ".png" : ".jpg");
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
  page(
    "title",
    title,
    section(
      "titlepage",
      "",
      `<h1 id="title">${title}</h1>\n` +
        (e.author ? `<p class="author">${escapeXml(e.author)}</p>\n` : ""),
      "page",
    ),
  );
  read("title");
  if (e.copyright.length) {
    page(
      "copyright",
      title,
      section(
        "copyright-page",
        "",
        `<div class="small">${paragraphs(e.copyright)}</div>\n`,
        "page",
      ),
    );
    read("copyright");
  }
  if (e.dedication.length) {
    page(
      "dedication",
      title,
      section(
        "dedication",
        "doc-dedication",
        paragraphs(e.dedication) + "\n",
        "page",
      ),
    );
    read("dedication");
  }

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
        section("chapter", "doc-chapter", chapterBody(chapter, e)),
      );
      read(id);
      start ||= id;
      chapters += `<li><a href="${id}.xhtml">${name}</a></li>\n`;
    }
    toc += act.name
      ? `<li><a href="${actId}.xhtml">${escapeXml(act.name)}</a>\n<ol>\n${chapters}</ol></li>\n`
      : chapters;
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
  const rights = escapeXml(e.copyright.filter(Boolean).join(" "));
  put(
    "package.opf",
    `<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id" xml:lang="${language}"${direction}>
<metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
<dc:identifier id="id">urn:uuid:${e.id}</dc:identifier>
${isbn ? `<dc:identifier>urn:isbn:${isbn}</dc:identifier>\n` : ""}<dc:title>${title}</dc:title>
<dc:language>${language}</dc:language>
${e.author ? `<dc:creator>${escapeXml(e.author)}</dc:creator>\n` : ""}${rights ? `<dc:rights>${rights}</dc:rights>\n` : ""}<meta property="dcterms:modified">${e.date.toISOString().replace(/\.\d{3}Z/, "Z")}</meta>
<meta property="schema:accessMode">textual</meta>
<meta property="schema:accessModeSufficient">textual</meta>
<meta property="schema:accessibilityFeature">structuralNavigation</meta>
<meta property="schema:accessibilityFeature">tableOfContents</meta>
<meta property="schema:accessibilityHazard">none</meta>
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
  // The same revision gives the same file, down to the last byte.
  return zipSync(files, { mtime: e.date });
}
