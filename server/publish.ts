import { paragraphs, cue, type Cue } from "../shared/scriptLayout.ts";
import PDFDocument from "pdfkit";
import { zipSync, strToU8, type Zippable } from "fflate";
import { type Project } from "../shared/model.ts";
import { prose } from "./ai.ts";
const clean = (s: string) =>
  s
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
export function epub(p: Project) {
  const files: Zippable = {
    mimetype: [strToU8("application/epub+zip"), { level: 0 }],
  };
  const put = (name: string, text: string) =>
    (files[name] = strToU8('<?xml version="1.0" encoding="UTF-8"?>' + text));
  put(
    "META-INF/container.xml",
    '<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="package.opf" media-type="application/oebps-package+xml"/></rootfiles></container>',
  );
  const page = (heading: string, body: string) =>
    '<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head><title>' +
    heading +
    "</title></head><body>" +
    body +
    "</body></html>";
  let manifest = "",
    spine = "",
    toc = "",
    i = 0;
  for (const a of p.acts)
    for (const c of a.chapters) {
      const key = "c" + ++i,
        heading = clean(
          (a.title ? a.title + " · " : "") + (c.title || "Chapter " + i),
        ),
        url = key + ".xhtml";
      manifest +=
        '<item id="' +
        key +
        '" href="' +
        url +
        '" media-type="application/xhtml+xml"/>';
      spine += '<itemref idref="' + key + '"/>';
      toc += '<li><a href="' + url + '">' + heading + "</a></li>";
      put(
        url,
        page(
          heading,
          "<h1>" +
            heading +
            "</h1>" +
            c.scenes
              .map(
                (s) =>
                  "<h2>" +
                  clean(s.title || "⁂") +
                  "</h2>" +
                  prose(s)
                    .split(/\n+/)
                    .map(
                      (t) =>
                        "<p>" +
                        clean(t)
                          .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
                          .replace(/\*(.+?)\*/g, "<em>$1</em>") +
                        "</p>",
                    )
                    .join(""),
              )
              .join(""),
        ),
      );
    }
  put(
    "nav.xhtml",
    page(
      clean(p.title),
      '<nav epub:type="toc"><h1>' +
        clean(p.title) +
        "</h1><ol>" +
        toc +
        "</ol></nav>",
    ),
  );
  put(
    "package.opf",
    '<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="id">urn:uuid:' +
      crypto.randomUUID() +
      "</dc:identifier><dc:title>" +
      clean(p.title) +
      "</dc:title><dc:language>en</dc:language><dc:creator>" +
      clean(p.author) +
      '</dc:creator><meta property="dcterms:modified">' +
      new Date().toISOString().replace(/\.\d{3}Z/, "Z") +
      '</meta></metadata><manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>' +
      manifest +
      "</manifest><spine>" +
      spine +
      "</spine></package>",
  );
  return Buffer.from(zipSync(files));
}
export function pdf(p: Project, screenplay = false) {
  return new Promise<Buffer>((resolve, reject) => {
    const out: Buffer[] = [];
    const doc = new PDFDocument({
      size: screenplay ? "LETTER" : "A4",
      margin: 60,
      info: { Title: p.title, Author: p.author },
    });
    doc.on("data", (b) => out.push(b));
    doc.on("error", reject);
    doc.on("end", () => resolve(Buffer.concat(out)));
    for (const lang of ["latin", "greek", "cyrillic", "latin-ext"])
      doc.registerFont(
        lang,
        "node_modules/@fontsource/noto-sans/files/noto-sans-" +
          lang +
          "-400-normal.woff",
      );
    function line(text: string, size = 12, indent = 0, width?: number) {
      const parts = text.match(
        /[\u0370-\u03ff]+|[\u0400-\u04ff]+|[\u0100-\u024f]+|[^\u0100-\u024f\u0370-\u04ff]+/g,
      ) || [" "];
      parts.forEach((v, i) =>
        doc
          .font(
            screenplay && /^[\x20-\x7e]*$/.test(v)
              ? "Courier"
              : /[\u0370-\u03ff]/.test(v)
                ? "greek"
                : /[\u0400-\u04ff]/.test(v)
                  ? "cyrillic"
                  : /[\u0100-\u024f]/.test(v)
                    ? "latin-ext"
                    : "latin",
          )
          .fontSize(size)
          .text(v, {
            continued: i < parts.length - 1,
            lineGap: screenplay ? 1 : 3,
            indent,
            ...(width ? { width } : {}),
          }),
      );
    }
    line(p.title, 28);
    line(p.author, 16);
    if (screenplay) {
      doc.addPage();
      for (const act of p.acts)
        for (const chapter of act.chapters)
          for (const scene of chapter.scenes) {
            let previous: Cue = "action";
            const blocks = paragraphs(scene);
            if (scene.title && cue(blocks[0]) !== "heading")
              line(scene.title.toUpperCase());
            for (const block of blocks) {
              previous = cue(block, previous);
              const offset = {
                character: 200,
                dialogue: 100,
                aside: 145,
                heading: 0,
                action: 0,
                transition: 300,
              }[previous];
              doc.x = 60 + offset;
              line(
                previous === "heading" ? block.toUpperCase() : block,
                12,
                0,
                previous === "dialogue" ? 260 : 492 - offset,
              );
            }
            doc.x = 60;
            doc.moveDown();
          }
      doc.end();
      return;
    }
    let n = 0;
    for (const a of p.acts)
      for (const c of a.chapters) {
        doc.addPage();
        line(a.title, 14);
        n++;
        line(c.title || "Chapter " + n, 21);
        for (const s of c.scenes) {
          doc.moveDown();
          line(s.title || "* * *", 15);
          doc.moveDown();
          for (const paragraph of prose(s).split(/\r?\n/))
            line(
              paragraph
                .replace(/\*\*(.+?)\*\*/g, "$1")
                .replace(/\*(.+?)\*/g, "$1"),
            );
        }
      }
    doc.end();
  });
}
