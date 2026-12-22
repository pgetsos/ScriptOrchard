import { Document, HeadingLevel, Packer, Paragraph, TextRun } from "docx";
import type { Project } from "../shared/model.ts";
import { prose } from "./ai.ts";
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
