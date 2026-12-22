import {
  AlignmentType,
  Bookmark,
  CommentRangeEnd,
  CommentRangeStart,
  CommentReference,
  Document,
  ExternalHyperlink,
  Footer,
  Header,
  HeadingLevel,
  LeaderType,
  LevelFormat,
  LevelSuffix,
  LineRuleType,
  Packer,
  PageNumber,
  Paragraph,
  SectionType,
  Tab,
  Table,
  TableCell,
  TableLayoutType,
  TableOfContents,
  TableRow,
  TabStopType,
  TextRun,
  UnderlineType,
  VerticalAlignTable,
  WidthType,
  type ICommentOptions,
  type INumberingOptions,
  type IParagraphOptions,
  type IParagraphStyleOptions,
  type ISectionOptions,
  type ParagraphChild,
} from "docx";
import {
  append,
  cleanText,
  inlineText,
  isRun,
  type Align,
  type Block,
  type Inline,
  type Run,
  type Table as Grid,
} from "../../shared/doc.ts";
import { pageSizes } from "../../shared/exports.ts";
import type { Scene } from "../../shared/model.ts";
import { wordCount } from "../../shared/text.ts";
import { lines, printed, webLinks, type Edition } from "./edition.ts";
import { capitals, readsRtl } from "./language.ts";

// Word files are made to be edited, so everything a writer may want to change
// later is a named style: chapters are headings, a scene break is "Scene
// Break". Our own Word import knows the structure again by these names.

/** Twentieths of a point. */
const point = 20,
  inch = 72 * point;
const looks = {
  book: {
    font: "Georgia",
    size: 11,
    line: 320,
    indent: 0.25 * inch,
    align: AlignmentType.JUSTIFIED,
    sign: "⁂",
    title: 24,
    chapter: 18,
    inner: 12,
  },
  // What agents and publishers ask for: easy to read, with room for notes.
  manuscript: {
    font: "Times New Roman",
    size: 12,
    line: 480,
    indent: 0.5 * inch,
    align: AlignmentType.LEFT,
    sign: "#",
    title: 12,
    chapter: 12,
    inner: 12,
  },
} as const;
type Look = (typeof looks)[keyof typeof looks];

/** Fonts Word has for scripts that share their characters. */
const easternFonts: Record<string, string> = {
  ja: "MS Mincho",
  ko: "Batang",
  zh: "SimSun",
};
const sides = {
  left: AlignmentType.LEFT,
  center: AlignmentType.CENTER,
  right: AlignmentType.RIGHT,
  justify: AlignmentType.JUSTIFIED,
};
const headings = [
  HeadingLevel.HEADING_1,
  HeadingLevel.HEADING_2,
  HeadingLevel.HEADING_3,
  HeadingLevel.HEADING_4,
  HeadingLevel.HEADING_5,
  HeadingLevel.HEADING_6,
];

const rtlScript =
  /[\p{Script=Hebrew}\p{Script=Arabic}\p{Script=Syriac}\p{Script=Thaana}\p{Script=Nko}]/u;
/**
 * Word needs to be told which words read from right to left. Spaces and marks
 * between two words of one direction go with them.
 */
function directions(text: string, rtl: boolean) {
  if (!rtl && !rtlScript.test(text)) return [{ text, rtl: false }];
  const out: { text: string; rtl: boolean }[] = [];
  let open = "",
    before: boolean | undefined;
  const add = (part: string, right: boolean) => {
    const last = out.at(-1);
    if (!part) return;
    if (last?.rtl === right) last.text += part;
    else out.push({ text: part, rtl: right });
  };
  for (const char of text) {
    const right = rtlScript.test(char);
    if (!right && !/[\p{L}\p{N}]/u.test(char)) {
      open += char;
      continue;
    }
    add(open, before === right || before === undefined ? right : rtl);
    open = "";
    add(char, right);
    before = right;
  }
  add(open, rtl);
  return out;
}

type Part = Paragraph | Table;
/** Adds blocks to a list. Word would join two tables that touch. */
function join(out: Part[], more: Part[]) {
  if (out.at(-1) instanceof Table && more[0] instanceof Table)
    out.push(new Paragraph({ style: "TableText" }));
  append(out, more);
}
type Marked = { id: number; from: number; to: number };
type Place = {
  /** How deep this is inside lists. */
  depth: number;
  left: number;
  right: number;
  cell?: boolean;
  quote?: boolean;
};

class Writer {
  private e: Edition;
  private look: Look;
  private manuscript: boolean;
  private width: number;
  private lists = 0;
  private numbering = new Map<
    string,
    INumberingOptions["config"][number]["levels"]
  >();
  private comments: ICommentOptions[] = [];
  /** Comments by the text they are attached to. */
  private marks = new Map<Inline[], Marked[]>();

  constructor(e: Edition) {
    this.e = e;
    this.manuscript = e.options.style === "manuscript";
    this.look = looks[e.options.style];
    this.width = pageSizes[e.options.page].width * point - 2 * inch;
  }

  // Text

  private run(run: Run, text: string, rtl: boolean) {
    return new TextRun({
      text: text.replace(/[\t\n\v\f\r]/g, " "),
      ...(run.bold ? { bold: true } : {}),
      ...(run.italic ? { italics: true } : {}),
      ...(run.underline && !run.link
        ? { underline: { type: UnderlineType.SINGLE } }
        : {}),
      ...(run.strike ? { strike: true } : {}),
      ...(run.sup ? { superScript: true } : run.sub ? { subScript: true } : {}),
      ...(run.highlight ? { highlight: "yellow" } : {}),
      ...(run.code ? { font: "Courier New" } : {}),
      ...(run.link ? { style: "Hyperlink" } : {}),
      ...(rtl ? { rightToLeft: true } : {}),
      ...(run.lang
        ? {
            language: rtl
              ? { bidirectional: run.lang }
              : { value: run.lang, eastAsia: run.lang },
          }
        : {}),
    });
  }
  private inline(source: Inline[], rtl: boolean): ParagraphChild[] {
    const out: ParagraphChild[] = [];
    const marks = this.marks.get(source) ?? [];
    const cuts = [...new Set(marks.flatMap(({ from, to }) => [from, to]))].sort(
      (a, b) => a - b,
    );
    let link: { url: string; children: ParagraphChild[] } | undefined;
    const close = () => {
      if (link)
        out.push(
          new ExternalHyperlink({ link: link.url, children: link.children }),
        );
      link = undefined;
    };
    const boundary = (at: number) => {
      if (!marks.length) return;
      const ends = marks.filter((m) => m.to === at),
        starts = marks.filter((m) => m.from === at);
      if (ends.length || starts.length) close();
      for (const { id } of ends)
        out.push(
          new CommentRangeEnd(id),
          new TextRun({ children: [new CommentReference(id)] }),
        );
      for (const { id } of starts) out.push(new CommentRangeStart(id));
    };
    let at = 0,
      next = 0;
    for (const part of webLinks(source)) {
      if (!isRun(part)) {
        if ("br" in part) {
          close();
          out.push(new TextRun({ break: 1 }));
        }
        continue;
      }
      if (part.link !== link?.url) close();
      for (let from = 0; from < part.text.length;) {
        if (cuts[next] === at) {
          boundary(at);
          next++;
        }
        const to = Math.min(
          part.text.length,
          from + (next < cuts.length ? cuts[next] - at : Infinity),
        );
        if (part.link) link ??= { url: part.link, children: [] };
        const target = link?.children ?? out;
        for (const piece of directions(part.text.slice(from, to), rtl))
          target.push(this.run(part, piece.text, piece.rtl));
        at += to - from;
        from = to;
      }
    }
    if (cuts[next] === at) boundary(at);
    close();
    return out;
  }
  private paragraph(
    inline: Inline[],
    { align, ...options }: IParagraphOptions & { align?: Align } = {},
  ) {
    const rtl = readsRtl(inlineText(inline), this.e.rtl);
    return new Paragraph({
      ...options,
      ...(rtl ? { bidirectional: true } : {}),
      ...(align ? { alignment: sides[align] } : {}),
      children: this.inline(inline, rtl),
    });
  }
  private plain(text: string, options: IParagraphOptions = {}) {
    return this.paragraph([{ text }], options);
  }

  // Blocks

  /** One list definition for each number that lists start with. */
  private listLevels(ordered: boolean, start: number) {
    const reference = ordered ? "ordered-" + start : "bullets";
    if (!this.numbering.has(reference))
      this.numbering.set(
        reference,
        Array.from({ length: 9 }, (_, level) => ({
          level,
          format: ordered ? LevelFormat.DECIMAL : LevelFormat.BULLET,
          text: ordered ? `%${level + 1}.` : "•–"[level % 2],
          suffix: LevelSuffix.TAB,
          start: ordered ? start : 1,
          alignment: AlignmentType.LEFT,
          style: {
            paragraph: {
              indent: {
                left: (level + 1) * 0.35 * inch,
                hanging: 0.25 * inch,
              },
            },
          },
        })),
      );
    return reference;
  }
  private blocks(
    list: Block[],
    place: Place,
    /** The first paragraph gets the sign or number of a list item. */
    item?: IParagraphOptions["numbering"],
  ): Part[] {
    const out: Part[] = [];
    const nested = place.depth > 0 || place.cell || place.quote;
    const indent =
      place.left || place.right
        ? { left: place.left, right: place.right, firstLine: 0 }
        : undefined;
    // A list that starts with something else still shows its first sign.
    if (item && list[0]?.type !== "paragraph" && list[0]?.type !== "heading")
      out.push(new Paragraph({ style: "ListText", numbering: item }));
    let first = !place.cell;
    for (const [i, b] of list.entries()) {
      const opens = first && !this.manuscript;
      switch (b.type) {
        case "paragraph": {
          const flat = b.align === "center" || b.align === "right";
          out.push(
            this.paragraph(b.inline, {
              align: b.align,
              style: place.cell
                ? "TableText"
                : place.quote
                  ? "Quote"
                  : place.depth
                    ? "ListText"
                    : opens
                      ? "FirstParagraph"
                      : "BodyText",
              ...(item && !i
                ? { numbering: item }
                : indent
                  ? { indent }
                  : flat && !nested
                    ? { indent: { firstLine: 0 } }
                    : {}),
            }),
          );
          break;
        }
        case "heading":
          out.push(
            this.paragraph(b.inline, {
              align: b.align,
              heading: headings[Math.min(6, b.level + 3) - 1],
              ...(item && !i ? { numbering: item } : {}),
            }),
          );
          break;
        case "list": {
          const level = Math.min(8, place.depth);
          const numbering = {
            reference: this.listLevels(b.ordered, b.start),
            instance: this.lists++,
            level,
          };
          for (const blocks of b.items)
            join(
              out,
              this.blocks(
                blocks,
                {
                  ...place,
                  depth: place.depth + 1,
                  left: (level + 1) * 0.35 * inch,
                  quote: false,
                },
                numbering,
              ),
            );
          break;
        }
        case "quote":
          join(
            out,
            this.blocks(b.blocks, {
              ...place,
              quote: true,
              // Deep nesting must leave room for the text.
              left: Math.min(place.left + 0.4 * inch, this.width / 2),
              right: Math.min(place.right + 0.4 * inch, this.width / 4),
            }),
          );
          break;
        case "table":
          join(out, [this.table(b, place)]);
          break;
        case "code":
          out.push(
            new Paragraph({
              style: "SourceCode",
              ...(indent ? { indent } : {}),
              children: b.text.split("\n").map(
                (text, i) =>
                  new TextRun({
                    text: text.replace(/\t/g, "    "),
                    ...(i ? { break: 1 } : {}),
                  }),
              ),
            }),
          );
          break;
        case "break":
          out.push(this.sceneBreak());
          break;
        // Pictures arrive with the export builder. Their description stays.
        case "image":
          if (b.alt)
            out.push(
              this.paragraph([{ text: "[" + b.alt + "]", italic: true }], {
                style: place.cell ? "TableText" : "BodyText",
              }),
            );
          break;
      }
      first = b.type === "heading" || b.type === "break";
    }
    return out;
  }
  private table(grid: Grid, place: Place) {
    // Columns that cells from rows above still reach into.
    const taken: number[] = [];
    let columns = 1;
    const rows = grid.rows.map((row) => {
      let col = 0;
      for (const cell of row) {
        while (taken[col] > 0) col++;
        for (let i = 0; i < cell.colspan; i++) taken[col++] = cell.rowspan;
      }
      columns = Math.max(columns, col);
      for (let i = 0; i < taken.length; i++)
        taken[i] = Math.max(0, (taken[i] ?? 0) - 1);
      return row;
    });
    const margin = 0.07 * inch;
    return new Table({
      width: { size: 0, type: WidthType.AUTO },
      layout: TableLayoutType.AUTOFIT,
      alignment: AlignmentType.CENTER,
      ...(this.e.rtl ? { visuallyRightToLeft: true } : {}),
      columnWidths: Array.from({ length: columns }, () =>
        Math.floor((this.width - 2 * place.left) / columns / 2),
      ),
      margins: { top: margin, bottom: margin, left: margin, right: margin },
      rows: rows.map((row, i) => {
        const cells = row.map((cell) => {
          const blocks = this.blocks(
            cell.header
              ? cell.blocks.map((b) =>
                  b.type === "paragraph"
                    ? {
                        ...b,
                        inline: b.inline.map((x) =>
                          isRun(x) ? { ...x, bold: true as const } : x,
                        ),
                      }
                    : b,
                )
              : cell.blocks,
            { depth: 0, left: 0, right: 0, cell: true },
          );
          // Every cell has to end with a paragraph.
          if (!(blocks.at(-1) instanceof Paragraph))
            blocks.push(new Paragraph({ style: "TableText" }));
          return new TableCell({
            children: blocks,
            verticalAlign: VerticalAlignTable.TOP,
            ...(cell.colspan > 1 ? { columnSpan: cell.colspan } : {}),
            ...(cell.rowspan > 1
              ? { rowSpan: Math.min(cell.rowspan, rows.length - i) }
              : {}),
          });
        });
        return new TableRow({
          children: cells,
          ...(!i && row.every((cell) => cell.header)
            ? { tableHeader: true }
            : {}),
        });
      }),
    });
  }
  private sceneBreak = () =>
    new Paragraph({
      style: "SceneBreak",
      children: [new TextRun(this.look.sign)],
    });

  // Comments

  /** Finds the words each comment is about, as the editor does. */
  private annotate({ comments }: Scene, blocks: Block[]) {
    if (!this.e.options.comments || !comments?.length) return;
    const texts: { inline: Inline[]; text: string; start: number }[] = [];
    // Positions as the editor counts them: one for each edge of a block.
    let at = 0;
    const visit = (list: Block[]) => {
      for (const b of list) {
        at++;
        if (b.type === "paragraph" || b.type === "heading") {
          const text = b.inline
            .map((part) => (isRun(part) ? part.text : ""))
            .join("");
          texts.push({ inline: b.inline, text, start: at });
          at += text.length;
        } else if (b.type === "quote") visit(b.blocks);
        else if (b.type === "list")
          for (const item of b.items) {
            at++;
            visit(item);
            at++;
          }
        else if (b.type === "table")
          for (const row of b.rows) {
            at++;
            for (const cell of row) {
              at++;
              visit(cell.blocks);
              at++;
            }
            at++;
          }
        else if (b.type === "code") at += b.text.length;
        at++;
      }
    };
    visit(blocks);
    if (!texts.length) return;
    for (const note of comments) {
      if (note.resolved) continue;
      const quote = cleanText(note.quote);
      let best: { inline: Inline[]; from: number; far: number } | undefined;
      if (quote)
        for (const { inline, text, start } of texts)
          for (const from of [
            text.lastIndexOf(quote, Math.max(0, note.from - start)),
            text.indexOf(quote, Math.max(0, note.from - start)),
          ]) {
            const far = Math.abs(start + from - note.from);
            if (from >= 0 && (!best || far < best.far))
              best = { inline, from, far };
          }
      const id = this.comments.length;
      const { inline, from } = best ?? { inline: texts[0].inline, from: 0 };
      const to = best ? from + quote.length : texts[0].text.length;
      if (to <= from) continue;
      const author = cleanText(note.author).trim();
      const body = lines(note.body);
      this.comments.push({
        id,
        author: author || "Reader",
        initials: Array.from(author || "R")[0],
        // Comments don't store when they were made. Word wants a date.
        date: this.e.date,
        children: [
          // The words are gone from the text, so the comment quotes them.
          ...(quote && !best ? ["“" + quote.replace(/\s+/g, " ") + "”"] : []),
          ...(body.length ? body : [""]),
        ].map((text) => this.plain(text, { style: "CommentText" })),
      });
      this.marks.set(inline, [
        ...(this.marks.get(inline) ?? []),
        { id, from, to },
      ]);
    }
  }

  // Parts of the book

  /**
   * The text, in one section for each act and chapter. At the top of a page,
   * Word leaves out the space above a heading unless a section starts there.
   */
  private text(only: boolean) {
    const { e } = this;
    const sections: Part[][] = [];
    for (const act of e.acts) {
      if (act.name)
        sections.push([
          this.heading(act.name, HeadingLevel.HEADING_1, "act" + act.act.id),
        ]);
      for (const chapter of act.chapters) {
        const out: Part[] = [];
        if (!only)
          out.push(
            this.heading(
              chapter.name,
              this.acts ? HeadingLevel.HEADING_2 : HeadingLevel.HEADING_1,
              "chapter" + chapter.n,
            ),
          );
        for (const [i, { title, blocks, scene }] of printed(
          chapter,
          e,
        ).entries()) {
          if (title)
            out.push(this.plain(title, { heading: HeadingLevel.HEADING_3 }));
          else if (i) out.push(this.sceneBreak());
          this.annotate(scene, blocks);
          join(out, this.blocks(blocks, { depth: 0, left: 0, right: 0 }));
        }
        // Word wants a paragraph after a table at the end.
        if (out.at(-1) instanceof Table)
          out.push(new Paragraph({ style: "FrontMatter" }));
        sections.push(out);
      }
    }
    return sections;
  }
  private get acts() {
    return this.e.acts.some((act) => act.name);
  }
  private heading(
    text: string,
    heading: IParagraphOptions["heading"],
    id: string,
  ) {
    const rtl = readsRtl(text, this.e.rtl);
    return new Paragraph({
      heading,
      ...(rtl ? { bidirectional: true } : {}),
      children: [
        new Bookmark({
          id: id.replace(/\W/g, "").slice(0, 40),
          children: this.inline([{ text }], rtl),
        }),
      ],
    });
  }
  private title(before: number) {
    const { title, author, words } = this.e;
    return [
      this.plain(title, {
        heading: HeadingLevel.TITLE,
        spacing: { before },
      }),
      ...(author
        ? [
            this.plain(
              this.manuscript && words.by ? words.by + " " + author : author,
              { style: "Subtitle" },
            ),
          ]
        : []),
    ];
  }
  /** Who to write to, how long the book is, its title, and its writer. */
  private manuscriptPage() {
    const { e } = this;
    const count = e.acts
      .flatMap((act) => act.chapters)
      .flatMap(({ chapter }) => chapter.scenes)
      .reduce((sum, scene) => sum + wordCount(scene), 0);
    const step = count < 1000 ? 10 : count < 17_500 ? 100 : 1000;
    const contact = lines(e.publishing.contact);
    if (!contact.length) contact.push(e.author);
    const length = e.words.words(
      Math.max(step, Math.round(count / step) * step),
    );
    return [
      ...contact.map((text, i) => {
        const rtl = readsRtl(text, e.rtl);
        return new Paragraph({
          style: "FrontMatter",
          ...(rtl ? { bidirectional: true } : {}),
          tabStops: [{ type: TabStopType.RIGHT, position: this.width }],
          children: [
            ...this.inline([{ text }], rtl),
            ...(i || !count
              ? []
              : [
                  new TextRun({ children: [new Tab()] }),
                  ...this.inline([{ text: length }], rtl),
                ]),
          ],
        });
      }),
      ...this.title(Math.max(1, 13 - contact.length) * 14 * point),
    ];
  }
  /** Title, copyright, dedication and contents, each on a page of its own. */
  private frontPages() {
    const { e } = this;
    const page = (list: string[], options: IParagraphOptions, before: number) =>
      list.map((text, i) =>
        this.plain(text, {
          style: "FrontMatter",
          ...options,
          ...(i ? {} : { spacing: { before } }),
        }),
      );
    const centred = { alignment: AlignmentType.CENTER };
    return [
      this.title(3 * inch),
      page(e.copyright, {}, 5 * inch),
      page(e.dedication, centred, 2.5 * inch),
      e.options.contents
        ? [
            this.plain(e.words.contents, { style: "TOCHeading" }),
            // Word fills in the page numbers when it updates the contents.
            new TableOfContents(e.words.contents, {
              hyperlink: true,
              headingStyleRange: this.acts ? "1-2" : "1-1",
              beginDirty: false,
              tabLeader: LeaderType.NONE,
            }),
          ]
        : [],
    ].filter((list) => list.length);
  }

  // The file

  private styles(): IParagraphStyleOptions[] {
    const { look, manuscript } = this;
    const flat = { left: 0, firstLine: 0 };
    const single = { line: 240, lineRule: LineRuleType.AUTO };
    const centred = { alignment: AlignmentType.CENTER, indent: flat };
    const small = manuscript ? look.size : look.size - 1;
    return [
      {
        id: "BodyText",
        name: "Body Text",
        basedOn: "Normal",
        quickFormat: true,
        paragraph: {
          indent: { firstLine: look.indent },
          alignment: look.align,
        },
      },
      {
        id: "FirstParagraph",
        name: "First Paragraph",
        basedOn: "BodyText",
        next: "BodyText",
        quickFormat: true,
        paragraph: { indent: { firstLine: 0 } },
      },
      {
        id: "ListText",
        name: "List Text",
        basedOn: "Normal",
        paragraph: manuscript ? {} : { spacing: { after: 4 * point } },
      },
      {
        id: "Quote",
        name: "Quote",
        basedOn: "Normal",
        quickFormat: true,
        paragraph: manuscript ? {} : { spacing: { after: 4 * point } },
      },
      {
        id: "TableText",
        name: "Table Text",
        basedOn: "Normal",
        paragraph: { spacing: single },
      },
      {
        id: "SceneBreak",
        name: "Scene Break",
        basedOn: "Normal",
        next: manuscript ? "BodyText" : "FirstParagraph",
        quickFormat: true,
        paragraph: {
          ...centred,
          ...(manuscript
            ? {}
            : { spacing: { before: 10 * point, after: 10 * point } }),
        },
      },
      {
        id: "SourceCode",
        name: "Source Code",
        basedOn: "Normal",
        paragraph: { spacing: { ...single, before: 120, after: 120 } },
        run: { font: "Courier New", size: small * 2 - 2, noProof: true },
      },
      {
        id: "FrontMatter",
        name: "Front Matter",
        basedOn: "Normal",
        paragraph: {
          spacing: single,
        },
        run: { size: small * 2 },
      },
      {
        id: "Subtitle",
        name: "Subtitle",
        basedOn: "Normal",
        next: "BodyText",
        quickFormat: true,
        paragraph: { ...centred, spacing: { after: 24 * point } },
        run: { size: (manuscript ? look.size : 14) * 2 },
      },
      {
        id: "TOCHeading",
        name: "TOC Heading",
        basedOn: "Normal",
        paragraph: {
          ...centred,
          spacing: { before: 0.8 * inch, after: 0.4 * inch },
        },
        run: { size: look.chapter * 2 },
      },
      ...[1, 2, 3].map((n) => ({
        id: "TOC" + n,
        name: "toc " + n,
        basedOn: "Normal",
        next: "Normal",
        paragraph: {
          indent: { left: (n - 1) * 0.25 * inch },
          spacing: { after: 4 * point },
          ...(this.e.rtl ? { alignment: AlignmentType.RIGHT } : {}),
        },
      })),
      {
        id: "Header",
        name: "header",
        basedOn: "Normal",
        paragraph: { spacing: single },
      },
      {
        id: "Footer",
        name: "footer",
        basedOn: "Normal",
        paragraph: { ...centred, spacing: single },
      },
      {
        id: "CommentText",
        name: "annotation text",
        basedOn: "Normal",
        paragraph: { spacing: single },
        run: { size: 20 },
      },
    ];
  }
  private header() {
    const { title, author, language, rtl } = this.e;
    const short =
      Array.from(title).length > 40
        ? title.slice(0, 40).replace(/\s+\S*$/, "")
        : title;
    const text = [author.split(" ").at(-1), capitals(short, language)]
      .filter(Boolean)
      .join(" / ");
    return new Header({
      children: [
        new Paragraph({
          style: "Header",
          ...(rtl ? { bidirectional: true } : {}),
          alignment: rtl ? AlignmentType.LEFT : AlignmentType.RIGHT,
          children: [
            ...this.inline([{ text: text + " / " }], rtl),
            new TextRun({ children: [PageNumber.CURRENT] }),
          ],
        }),
      ],
    });
  }

  make() {
    const { e, look, manuscript } = this;
    const { width, height } = pageSizes[e.options.page];
    const page = {
      size: {
        width: Math.round(width * point),
        height: Math.round(height * point),
      },
      margin: {
        top: inch,
        bottom: inch,
        left: inch,
        right: inch,
        header: inch / 2,
        footer: inch / 2,
      },
    };
    const chapters = e.acts.flatMap((act) => act.chapters);
    // A story of one chapter without a name starts below its title.
    const only =
      manuscript &&
      !this.acts &&
      chapters.length === 1 &&
      !chapters[0].chapter.title.trim();
    const text = this.text(only);
    const sections: ISectionOptions[] = [];
    if (manuscript) {
      const first = this.manuscriptPage();
      sections.push({
        properties: { page, titlePage: true },
        headers: { default: this.header() },
        children: only ? [...first, ...text.shift()!] : first,
      });
    } else
      for (const children of this.frontPages())
        sections.push({ properties: { page }, children });
    const footer = new Footer({
      children: [
        new Paragraph({
          style: "Footer",
          children: [new TextRun({ children: [PageNumber.CURRENT] })],
        }),
      ],
    });
    for (const [i, children] of text.entries())
      sections.push({
        properties: {
          type: SectionType.NEXT_PAGE,
          page: i || manuscript ? page : { ...page, pageNumbers: { start: 1 } },
        },
        // The sections that follow take it over.
        ...(i || manuscript ? {} : { footers: { default: footer } }),
        children,
      });
    const base = e.language.toLowerCase().split("-")[0];
    const eastAsia = easternFonts[base];
    const font = {
      ascii: look.font,
      hAnsi: look.font,
      cs: "Times New Roman",
      ...(eastAsia ? { eastAsia } : {}),
    };
    const heading = (
      size: number,
      before: number,
      after: number,
      more: object = {},
      bold = false,
    ) => ({
      basedOn: "Normal",
      next: manuscript ? "BodyText" : "FirstParagraph",
      quickFormat: true,
      paragraph: {
        alignment: AlignmentType.CENTER,
        keepNext: true,
        keepLines: true,
        spacing: { before, after },
        ...more,
      },
      run: { font, size: size * 2, color: "000000", bold, italics: false },
    });
    const chapter = heading(
      look.chapter,
      manuscript ? 2.5 * inch : 1.2 * inch,
      manuscript ? 24 * point : 0.6 * inch,
      { pageBreakBefore: true },
    );
    const inner = heading(look.inner, 12 * point, 6 * point, {}, true);
    const document = new Document({
      title: e.title,
      ...(e.author ? { creator: e.author } : { creator: "" }),
      description: "",
      lastModifiedBy: e.author,
      styles: {
        default: {
          document: {
            run: {
              font,
              size: look.size * 2,
              language: {
                value: e.language === "und" ? "en" : e.language,
                ...(eastAsia ? { eastAsia: e.language } : {}),
                ...(e.rtl ? { bidirectional: e.language } : {}),
              },
            },
            paragraph: {
              spacing: { line: look.line, lineRule: LineRuleType.AUTO },
            },
          },
          title: heading(look.title, 0, 12 * point),
          heading1: chapter,
          heading2: chapter,
          heading3: inner,
          heading4: inner,
          heading5: inner,
          heading6: heading(look.inner, 12 * point, 6 * point),
          hyperlink: { run: { color: "0563C1", underline: {} } },
        },
        paragraphStyles: this.styles(),
      },
      // Keeps a line that ends with a break from being stretched.
      compatibility: { doNotExpandShiftReturn: true },
      numbering: {
        config: [...this.numbering].map(([reference, levels]) => ({
          reference,
          levels,
        })),
      },
      ...(this.comments.length
        ? { comments: { children: this.comments } }
        : {}),
      sections,
    });
    return Packer.toBuffer(document);
  }
}
export const docxFile = (e: Edition): Promise<Buffer> => new Writer(e).make();
