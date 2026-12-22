import mammoth from "mammoth";
import { Document, HeadingLevel, Packer, Paragraph, TextRun } from "docx";
import { zipSync } from "fflate";
import { unzip } from "./unzip.ts";
import {
  blank,
  newAct,
  newChapter,
  newScene,
  type Project,
} from "../shared/model.ts";
import { prose } from "./ai.ts";
import TurndownService from "turndown";
export async function word(p: Project) {
  const children: Paragraph[] = [];
  const heading = (
    text: string,
    heading: (typeof HeadingLevel)[keyof typeof HeadingLevel],
  ) => children.push(new Paragraph({ heading, text }));
  heading(p.title, HeadingLevel.TITLE);
  if (p.author)
    children.push(new Paragraph({ text: p.author, style: "Subtitle" }));
  for (const [i, a] of p.acts.entries()) {
    heading(a.title || "Act " + (i + 1), HeadingLevel.HEADING_1);
    for (const [j, c] of a.chapters.entries()) {
      heading(c.title || "Chapter " + (j + 1), HeadingLevel.HEADING_2);
      for (const [k, s] of c.scenes.entries()) {
        heading(s.title || "Scene " + (k + 1), HeadingLevel.HEADING_3);
        for (const line of prose(s).split(/\r?\n/)) {
          children.push(
            new Paragraph({
              children: line
                .split(/(\*\*[^*]+\*\*|_[^_]+_|\*[^*]+\*)/)
                .map((part, i) => {
                  const b = part.startsWith("**");
                  return new TextRun(
                    i % 2
                      ? {
                          text: part.slice(b ? 2 : 1, b ? -2 : -1),
                          bold: b,
                          italics: !b,
                        }
                      : part,
                  );
                }),
            }),
          );
        }
      }
    }
  }
  return Packer.toBuffer(
    new Document({
      title: p.title,
      creator: p.author,
      sections: [{ children }],
    }),
  );
}
export async function fromWord(buffer: Buffer) {
  // Mammoth decompresses without a limit, so it gets a fresh archive holding
  // only the text parts already read within one. Images are not imported.
  const parts = unzip(buffer, {
    wanted: (name) => /\.(xml|rels)$/i.test(name),
    maxBytes: 40_000_000,
    maxFiles: 5000,
  });
  if (!parts.has("word/document.xml")) throw Error("Missing Word content");
  const checked = zipSync(Object.fromEntries(parts), { level: 0 });
  const result = await mammoth.convertToHtml(
    { buffer: Buffer.from(checked) },
    {
      styleMap: ["p.Title => nw-title:fresh", "p.Subtitle => nw-author:fresh"],
      convertImage: mammoth.images.imgElement(async () => ({ src: "" })),
    },
  );
  const p = blank(),
    md = new TurndownService();
  let a = p.acts[0],
    c = a.chapters[0],
    s = c.scenes[0];
  for (const part of result.value.split(
    /(<(?:h[1-3]|nw-title|nw-author)>.*?<\/(?:h[1-3]|nw-title|nw-author)>)/gs,
  )) {
    const value = md
      .turndown(
        part.replace(
          /^<(?:h[1-3]|nw-title|nw-author)>|<\/(?:h[1-3]|nw-title|nw-author)>$/g,
          "",
        ),
      )
      .trim();
    if (!value) continue;
    if (part.startsWith("<nw-title>")) p.title = value;
    else if (part.startsWith("<nw-author>")) p.author = value;
    else if (part.startsWith("<h1>")) {
      if (a.title || c.title || s.title || s.body) {
        a = newAct();
        p.acts.push(a);
        c = a.chapters[0];
        s = c.scenes[0];
      }
      a.title = value;
    } else if (part.startsWith("<h2>")) {
      if (c.title || s.title || s.body) {
        c = newChapter();
        a.chapters.push(c);
        s = c.scenes[0];
      }
      c.title = value;
    } else if (part.startsWith("<h3>")) {
      if (s.title || s.body) {
        s = newScene();
        c.scenes.push(s);
      }
      s.title = value;
    } else s.body += (s.body ? "\n\n" : "") + value;
  }
  return p;
}
