import test from "node:test";
import assert from "node:assert/strict";
import {
  AlignmentType,
  Document,
  FootnoteReferenceRun,
  HeadingLevel,
  LevelFormat,
  Packer,
  Paragraph,
  Table,
  TableCell,
  TableRow,
  TextRun,
  UnderlineType,
  type IParagraphOptions,
} from "docx";
import { fromWord } from "../server/read-word.ts";
import { schema } from "../shared/schema.ts";
import type { Project } from "../shared/model.ts";

const heading = (n: 1 | 2 | 3 | 4, text: string) =>
  new Paragraph({ text, heading: HeadingLevel[`HEADING_${n}`] });
const styled = (style: string, text: string) => new Paragraph({ text, style });
const p = (text: string, more: IParagraphOptions = {}) =>
  new Paragraph({ ...more, children: [new TextRun(text)] });
async function read(
  children: (Paragraph | Table)[],
  more: Partial<ConstructorParameters<typeof Document>[0]> = {},
) {
  const file = await Packer.toBuffer(
    new Document({ ...more, sections: [{ children }] }),
  );
  return schema.parse(await fromWord(file));
}
/** Titles and bodies: { act: { chapter: ["scene | body"] } }. */
const shape = (book: Project) =>
  book.acts.map((a) => [
    a.title,
    ...a.chapters.map((c) => [
      c.title,
      ...c.scenes.map((s) => s.title + "|" + s.body),
    ]),
  ]);

test("a document that uses only Heading 1 has chapters, not acts", async () => {
  const book = await read([
    heading(1, "One"),
    p("A."),
    heading(1, "Two"),
    p("B."),
    p("C."),
  ]);
  assert.deepEqual(shape(book), [
    ["", ["One", "|<p>A.</p>"], ["Two", "|<p>B.</p><p>C.</p>"]],
  ]);
  assert.equal(book.title, "Untitled project");
});

test("Title, Heading 1 and Heading 2 are book, acts and chapters", async () => {
  const book = await read([
    new Paragraph({ text: "The Mill", heading: HeadingLevel.TITLE }),
    styled("Subtitle", "by Nell Tide"),
    heading(1, "Part one"),
    heading(2, "Dawn"),
    p("A."),
    heading(2, "Noon"),
    p("B."),
    heading(1, "Part two"),
    heading(2, "Dusk"),
    heading(3, "At the river"),
    p("C."),
  ]);
  assert.equal(book.title, "The Mill");
  assert.equal(book.author, "Nell Tide");
  assert.deepEqual(shape(book), [
    ["Part one", ["Dawn", "|<p>A.</p>"], ["Noon", "|<p>B.</p>"]],
    ["Part two", ["Dusk", "At the river|<p>C.</p>"]],
  ]);
});

test("quotations stay quotations", async () => {
  const book = await read([p("A."), styled("Quote", "Q."), p("B.")]);
  assert.deepEqual(shape(book), [
    ["", ["", "|<p>A.</p><blockquote><p>Q.</p></blockquote><p>B.</p>"]],
  ]);
});

test("a single Heading 1 above the chapters is the name of the book", async () => {
  const parts = [
    heading(1, "The Mill"),
    heading(2, "Dawn"),
    p("A."),
    heading(2, "Noon"),
    p("B."),
  ];
  const book = await read(parts);
  assert.equal(book.title, "The Mill");
  assert.deepEqual(shape(book), [
    ["", ["Dawn", "|<p>A.</p>"], ["Noon", "|<p>B.</p>"]],
  ]);
  // Below a title it is the first part.
  const parted = await read([
    new Paragraph({ text: "Book", heading: HeadingLevel.TITLE }),
    ...parts,
  ]);
  assert.equal(parted.title, "Book");
  assert.equal(parted.acts[0].title, "The Mill");
});

test("Heading 1 with Heading 3, and Heading 2 or 3 alone", async () => {
  assert.deepEqual(
    shape(await read([heading(1, "One"), heading(3, "Gate"), p("A.")])),
    [["", ["One", "Gate|<p>A.</p>"]]],
  );
  assert.deepEqual(
    shape(await read([heading(2, "One"), p("A."), heading(2, "Two")])),
    [["", ["One", "|<p>A.</p>"], ["Two", "|"]]],
  );
  assert.deepEqual(
    shape(await read([p("Intro."), heading(3, "Gate"), p("A.")])),
    [["", ["", "|<p>Intro.</p>", "Gate|<p>A.</p>"]]],
  );
  assert.deepEqual(shape(await read([p("A."), p("B.")])), [
    ["", ["", "|<p>A.</p><p>B.</p>"]],
  ]);
});

test("a style of the writer's own with an outline level is a heading", async () => {
  const book = await read(
    [
      styled("Opening", "One"),
      p("A."),
      styled("Second", "Two"),
      styled("Loop", "B."),
      new Paragraph({ text: "Contents", style: "TOCHeading" }),
    ],
    {
      styles: {
        paragraphStyles: [
          { id: "Opening", name: "Opening", basedOn: "Heading1" },
          { id: "Second", name: "Second", paragraph: { outlineLevel: 0 } },
          { id: "Loop", name: "Loop", basedOn: "Loop" },
          {
            id: "TOCHeading",
            name: "TOC Heading",
            basedOn: "Heading1",
            paragraph: { outlineLevel: 9 },
          },
        ],
        default: { heading1: { paragraph: { outlineLevel: 0 } } },
      },
    },
  );
  assert.deepEqual(shape(book), [
    ["", ["One", "|<p>A.</p>"], ["Two", "|<p>B.</p>"]],
  ]);
});

test("titles keep backslashes, stars and brackets as typed", async () => {
  const odd = String.raw`C:\new *star* _under_ [x] 1. # & <b>`;
  const book = await read([
    new Paragraph({ text: odd, heading: HeadingLevel.TITLE }),
    heading(1, odd),
    heading(2, odd),
    heading(3, odd),
    p(odd),
  ]);
  const act = book.acts[0],
    scene = act.chapters[0].scenes[0];
  for (const title of [book.title, act.title, act.chapters[0].title])
    assert.equal(title, odd);
  assert.equal(scene.title, odd);
  assert.equal(
    scene.body,
    String.raw`<p>C:\new *star* _under_ [x] 1. # &amp; &lt;b&gt;</p>`,
  );
});

test("formatting, lists, tables and alignment survive", async () => {
  const list = (text: string, reference: string, level = 0) =>
    new Paragraph({ text, numbering: { reference, level } });
  const format = (kind: (typeof LevelFormat)[keyof typeof LevelFormat]) =>
    [0, 1].map((level) => ({ level, format: kind, text: "%1." }));
  const book = await read(
    [
      new Paragraph({
        children: [
          new TextRun("A "),
          new TextRun({ text: "bold", bold: true }),
          new TextRun(" "),
          new TextRun({ text: "both", bold: true, italics: true }),
          new TextRun(" "),
          new TextRun({
            text: "line",
            underline: { type: UnderlineType.SINGLE },
          }),
          new TextRun({ text: "gone", strike: true }),
          new TextRun({ text: "2", superScript: true }),
          new TextRun({ text: " up" }),
          new TextRun({ text: "next", break: 1 }),
        ],
      }),
      list("one", "numbers"),
      list("two", "numbers"),
      list("dot", "dots"),
      list("inner", "dots", 1),
      p("Middle", { alignment: AlignmentType.CENTER }),
      p("Right", { alignment: AlignmentType.RIGHT }),
      p("", {}),
      new Table({
        rows: [
          new TableRow({
            children: ["a", "b"].map(
              (text) => new TableCell({ children: [p(text)] }),
            ),
          }),
        ],
      }),
      heading(4, "Inside"),
    ],
    {
      numbering: {
        config: [
          { reference: "numbers", levels: format(LevelFormat.DECIMAL) },
          { reference: "dots", levels: format(LevelFormat.BULLET) },
        ],
      },
    },
  );
  assert.equal(
    book.acts[0].chapters[0].scenes[0].body,
    "<p>A <strong>bold</strong> <strong><em>both</em></strong> <u>line</u><s>gone</s><sup>2</sup> up<br>next</p>" +
      "<ol><li><p>one</p></li><li><p>two</p></li></ol>" +
      "<ul><li><p>dot</p><ul><li><p>inner</p></li></ul></li></ul>" +
      '<p style="text-align: center">Middle</p><p style="text-align: right">Right</p>' +
      '<table><tbody><tr><td colspan="1" rowspan="1"><p>a</p></td><td colspan="1" rowspan="1"><p>b</p></td></tr></tbody></table>' +
      "<h1>Inside</h1>",
  );
});

test("a footnote stands where its number was", async () => {
  const note = (id: number) => new FootnoteReferenceRun(id);
  const book = await read(
    [
      new Paragraph({
        heading: HeadingLevel.HEADING_1,
        children: [new TextRun("One"), note(1)],
      }),
      new Paragraph({ children: [new TextRun("A."), note(2)] }),
      p("***"),
      new Paragraph({
        children: [new TextRun("B."), note(3), new TextRun(" C.")],
      }),
    ],
    {
      footnotes: {
        1: { children: [p("On the title.")] },
        2: { children: [p("First."), p("More.")] },
        3: {
          children: [
            new Paragraph({
              children: [new TextRun({ text: "Second.", italics: true })],
            }),
          ],
        },
      },
    },
  );
  const shown = JSON.stringify(shape(book)),
    ids = [...shown.matchAll(/data-footnote=\\"([\w-]{8,64})/g)].map(
      (x) => x[1],
    );
  assert.equal(new Set(ids).size, 3);
  assert.deepEqual(
    JSON.parse(ids.reduce((text, id, i) => text.replace(id, "n" + i), shown)),
    [
      [
        "",
        [
          "One",
          '|<p><span data-footnote="n0">On the title.</span>A.<span data-footnote="n1">First.<br>More.</span></p>',
          '|<p>B.<span data-footnote="n2"><em>Second.</em></span> C.</p>',
        ],
      ],
    ],
  );
});

test("a note that two scenes refer to is a note in both", async () => {
  const note = () =>
    new Paragraph({
      children: [new TextRun("A."), new FootnoteReferenceRun(1)],
    });
  const book = await read([note(), p("***"), note()], {
    footnotes: { 1: { children: [p("Long.")] } },
  });
  const bodies = book.acts[0].chapters[0].scenes.map((s) => s.body);
  assert.equal(bodies.length, 2);
  assert.match(
    bodies[0],
    /^<p>A\.<span data-footnote="[\w-]+">Long\.<\/span><\/p>$/,
  );
  assert.match(
    bodies[1],
    /^<p>A\.<span data-footnote="[\w-]+">Long\.<\/span><\/p>$/,
  );
  assert.notEqual(bodies[0], bodies[1]);
});

test("a line of signs divides scenes, and our own files say where", async () => {
  const other = await read([
    heading(1, "One"),
    p("***"),
    p("A."),
    p("* * *", { alignment: AlignmentType.CENTER }),
    p("⁂"),
    p("B."),
    p("#"),
    heading(1, "Two"),
    p("C."),
    p("---"),
  ]);
  assert.deepEqual(shape(other), [
    ["", ["One", "|<p>A.</p>", "|<p>B.</p>"], ["Two", "|<p>C.</p>"]],
  ]);
  const own = await read([
    new Paragraph({ text: "The Mill", heading: HeadingLevel.TITLE }),
    styled("FrontMatter", "4,000 words"),
    styled("TOC1", "One 3"),
    heading(1, "Chapter 1"),
    p("A."),
    styled("SceneBreak", "#"),
    p("B."),
    p("***"),
    p("C."),
    heading(1, "Two"),
    p("D."),
  ]);
  // An invented chapter name is an empty title again.
  assert.deepEqual(shape(own), [
    ["", ["", "|<p>A.</p>", "|<p>B.</p><hr><p>C.</p>"], ["Two", "|<p>D.</p>"]],
  ]);
});

test("a title that comes late, or in a table, loses no words", async () => {
  const title = new Paragraph({ text: "Late", heading: HeadingLevel.TITLE });
  const book = await read([
    p("A."),
    title,
    new Table({
      rows: [
        new TableRow({
          children: [
            new TableCell({ children: [title] }),
            new TableCell({ children: [p("cell")] }),
          ],
        }),
      ],
    }),
  ]);
  const { body } = book.acts[0].chapters[0].scenes[0];
  for (const word of ["A.", "Late", "cell"]) assert.ok(body.includes(word));
  assert.equal(book.title, "Untitled project");
});
