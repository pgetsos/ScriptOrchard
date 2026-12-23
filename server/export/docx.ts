import {
  AlignmentType,
  BorderStyle,
  Bookmark,
  CommentRangeEnd,
  CommentRangeStart,
  CommentReference,
  Document,
  ExternalHyperlink,
  Footer,
  FootnoteReferenceRun,
  Header,
  HeadingLevel,
  ImageRun,
  LeaderType,
  LevelFormat,
  LevelSuffix,
  LineRuleType,
  NoteNumberRestart,
  Packer,
  PageNumber,
  Paragraph,
  SectionType,
  StyleLevel,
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
  isNote,
  isRun,
  type Align,
  type Block,
  type Image,
  type Inline,
  type Note,
  type Run,
  type Table as Grid,
} from "../../shared/doc.ts";
import { locator } from "../../shared/anchor.ts";
import { pageSizes } from "../../shared/exports.ts";
import type { Scene } from "../../shared/model.ts";
import {
  afterStory,
  chapterHead,
  contactLines,
  lines,
  manuscriptHeader,
  printed,
  roundedLength,
  sceneMark,
  single,
  webLinks,
  type Edition,
} from "./edition.ts";
import { readsRtl } from "./language.ts";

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
    title: 12,
    chapter: 12,
    inner: 12,
  },
} as const;
type Look = {
  [K in keyof (typeof looks)["book"]]: K extends "font"
    ? string
    : K extends "align"
      ? (typeof looks)["book" | "manuscript"]["align"]
      : number;
};
// Fonts that are on nearly every computer.
const typefaces = {
  serif: { book: "Georgia", manuscript: "Times New Roman" },
  sans: { book: "Arial", manuscript: "Arial" },
  mono: { book: "Courier New", manuscript: "Courier New" },
};
const spaced = { single: 240, wide: 360, double: 480 };
/** How photos are turned and mirrored, by the way the camera was held. */
const turns = [
  {},
  { flip: { horizontal: true } },
  { rotation: 180 },
  { flip: { vertical: true } },
  { rotation: 90, flip: { vertical: true } },
  { rotation: 90 },
  { rotation: 270, flip: { vertical: true } },
  { rotation: 270 },
];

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
const hasPicture = (grid: Grid): boolean =>
  grid.rows.some((row) =>
    row.some(({ blocks }) =>
      blocks.some(
        (b) => b.type === "image" || (b.type === "table" && hasPicture(b)),
      ),
    ),
  );
/** Where a comment starts and ends in one paragraph, if it does so there. */
type Marked = { id: number; from?: number; to?: number };
type Place = {
  /** How deep this is inside lists. */
  depth: number;
  left: number;
  right: number;
  cell?: boolean;
  quote?: boolean;
  /** Width of the text, where it is not that of the page. */
  width?: number;
};

class Writer {
  private e: Edition;
  private look: Look;
  private manuscript: boolean;
  private width: number;
  private margin: number;
  /** Footnotes by the number Word knows them by. */
  private notes: { children: Paragraph[] }[] = [];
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
    const { style, font, spacing, page } = e.options;
    this.manuscript = style === "manuscript";
    this.look = {
      ...looks[style],
      ...(font === "standard" ? {} : { font: typefaces[font][style] }),
      ...(spacing === "standard" ? {} : { line: spaced[spacing] }),
    };
    const { width } = pageSizes[page];
    this.margin = Math.round(Math.min(inch, width * point * 0.13));
    this.width = Math.round(width * point) - 2 * this.margin;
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
    const cuts = [...new Set(marks.flatMap(({ from, to }) => [from, to]))]
      .filter((x) => x !== undefined)
      .sort((a, b) => a - b);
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
        close();
        out.push(
          isNote(part) ? this.footnote(part) : new TextRun({ break: 1 }),
        );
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
  private footnote({ note }: Note) {
    this.notes.push({
      children: [
        // Word puts the number right before the first word.
        this.paragraph([{ text: " " }, ...note], { style: "FootnoteText" }),
      ],
    });
    return new FootnoteReferenceRun(this.notes.length);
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
        case "image":
          append(out, this.picture(b, place, item && !i ? undefined : indent));
          break;
      }
      first = b.type === "heading" || b.type === "break";
    }
    return out;
  }
  private picture(
    image: Image,
    place: Place,
    indent: IParagraphOptions["indent"],
  ): Part[] {
    const picture = this.e.picture(image)!;
    const { percent = 100, align = "center", alt, caption } = image;
    const room = (place.width ?? this.width) - place.left - place.right;
    // Points. A picture leaves room for a caption on its page.
    const tall =
      pageSizes[this.e.options.page].height - (2 * this.margin) / point - 72;
    let width = Math.max(12, ((room / point) * percent) / 100),
      height = (width * picture.height) / picture.width;
    if (height > tall) {
      width *= tall / height;
      height = tall;
    }
    // One turned by a quarter has its sides in the other order.
    const [across, down] =
      picture.turned > 4 ? [height, width] : [width, height];
    const captioned = !!caption && !!inlineText(caption).trim();
    const words = cleanText(alt ?? "").replace(/\s+/g, " ");
    return [
      new Paragraph({
        style: "Picture",
        alignment: sides[align],
        ...(indent ? { indent } : {}),
        ...(captioned ? { keepNext: true } : {}),
        children: [
          new ImageRun({
            type: picture.kind === "jpeg" ? "jpg" : (picture.kind as "png"),
            data: picture.data,
            transformation: {
              width: Math.max(1, Math.round((across * 96) / 72)),
              height: Math.max(1, Math.round((down * 96) / 72)),
              ...turns[picture.turned - 1],
            },
            ...(alt === "" ? { decorative: true } : {}),
            ...(words ? { altText: { name: "", description: words } } : {}),
          }),
        ],
      }),
      ...(captioned
        ? [
            this.paragraph(caption, {
              style: "Caption",
              align,
              ...(indent ? { indent } : {}),
            }),
          ]
        : []),
    ];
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
    // Word makes columns as wide as their words, but not as their pictures.
    const share = Math.floor(
      ((place.width ?? this.width) - place.left - place.right) /
        columns /
        (hasPicture(grid) ? 1 : 2),
    );
    return new Table({
      width: { size: 0, type: WidthType.AUTO },
      layout: TableLayoutType.AUTOFIT,
      alignment: AlignmentType.CENTER,
      ...(this.e.rtl ? { visuallyRightToLeft: true } : {}),
      columnWidths: Array.from({ length: columns }, () => share),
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
            {
              depth: 0,
              left: 0,
              right: 0,
              cell: true,
              width: share * cell.colspan - 2 * margin,
            },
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
  private sceneBreak() {
    const sign = sceneMark(this.e);
    if (sign === "space") return new Paragraph({ style: "SceneBreak" });
    if (sign !== "line")
      return new Paragraph({
        style: "SceneBreak",
        children: [new TextRun(sign)],
      });
    const side = Math.round(this.width * 0.4);
    return new Paragraph({
      style: "SceneBreak",
      indent: { left: side, right: side, firstLine: 0 },
      border: {
        bottom: { style: BorderStyle.SINGLE, size: 4, color: "auto", space: 1 },
      },
    });
  }

  // Comments

  /** Finds the words each comment is about, as the editor does. */
  private annotate({ comments }: Scene, blocks: Block[]) {
    if (!this.e.options.comments || !comments?.length) return;
    const texts: { inline: Inline[]; text: string; at: number; in: number }[] =
      [];
    // Positions as the editor counts them: one for each edge of a block.
    let at = 0;
    const read = (inline: Inline[]) => {
      let length = 0;
      for (const part of inline)
        if (isRun(part)) {
          texts.push({ inline, text: part.text, at, in: length });
          length += part.text.length;
          at += part.text.length;
        } else at++;
    };
    const visit = (list: Block[]) => {
      for (const b of list) {
        at++;
        if (b.type === "paragraph" || b.type === "heading") read(b.inline);
        else if (b.type === "quote") visit(b.blocks);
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
        else if (b.type === "image") {
          at++;
          read(b.caption ?? []);
          at++;
        }
        at++;
      }
    };
    visit(blocks);
    const opening = texts.find((x) => x.text);
    if (!opening) return;
    const find = locator(texts);
    /** The paragraph of the character at a place, and its number there. */
    const inside = (place: number) => {
      const x = texts.findLast((x) => x.text && x.at <= place)!;
      return { inline: x.inline, n: x.in + place - x.at };
    };
    for (const note of comments) {
      if (note.resolved) continue;
      const quote = cleanText(note.quote).trim(),
        place = quote ? find(quote, note.from) : undefined;
      const first = place
        ? inside(place.from)
        : { inline: opening.inline, n: 0 };
      const last = place
        ? inside(place.to - 1)
        : {
            inline: opening.inline,
            n:
              opening.inline.reduce(
                (n, x) => n + (isRun(x) ? x.text.length : 0),
                0,
              ) - 1,
          };
      // The words are gone from the text, so the comment quotes them.
      const gone =
        quote && !place ? ["“" + quote.replace(/\s+/g, " ") + "”"] : [];
      const start = this.comments.length;
      const mark = (inline: Inline[], marked: Marked) =>
        this.marks.set(inline, [...(this.marks.get(inline) ?? []), marked]);
      for (const x of [note, ...(note.replies ?? [])]) {
        const id = this.comments.length,
          author = cleanText(x.author).trim(),
          body = lines(x.body),
          written = Date.parse(x.at ?? "");
        this.comments.push({
          id,
          ...(id > start ? { parentId: start } : {}),
          author: author || "Reader",
          initials: Array.from(author || "R")[0],
          // Older comments have no date. Word wants one.
          date: written ? new Date(written) : this.e.date,
          children: [
            ...(id === start ? gone : []),
            ...(body.length ? body : [""]),
          ].map((text) => this.plain(text, { style: "CommentText" })),
        });
        if (first.inline === last.inline)
          mark(first.inline, { id, from: first.n, to: last.n + 1 });
        else {
          mark(first.inline, { id, from: first.n });
          mark(last.inline, { id, to: last.n + 1 });
        }
      }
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
        if (!only) {
          const { number } = chapterHead(chapter, e);
          if (number) out.push(this.plain(number, { style: "ChapterNumber" }));
          out.push(
            this.heading(
              chapter.name,
              this.acts ? HeadingLevel.HEADING_2 : HeadingLevel.HEADING_1,
              "chapter" + chapter.n,
              number ? { spacing: { before: 0 } } : undefined,
            ),
          );
        }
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
    if (!this.manuscript)
      for (const { id, name, text } of afterStory(e))
        sections.push([
          this.heading(name, undefined, id, { style: "FrontMatterHeading" }),
          ...text.map((line) =>
            this.plain(line, {
              style: "FrontMatter",
              spacing: { after: 6 * point },
              ...(id === "alsoBy" && e.options.heading !== "left"
                ? { alignment: AlignmentType.CENTER }
                : {}),
            }),
          ),
        ]);
    return sections;
  }
  private get acts() {
    return this.e.acts.some((act) => act.name);
  }
  private heading(
    text: string,
    heading: IParagraphOptions["heading"],
    id: string,
    options: IParagraphOptions = {},
  ) {
    const rtl = readsRtl(text, this.e.rtl);
    return new Paragraph({
      ...(heading ? { heading } : {}),
      ...options,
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
    const { e } = this,
      contact = contactLines(e),
      length = roundedLength(e);
    return [
      ...contact.map((text, i) => {
        const rtl = readsRtl(text, e.rtl);
        return new Paragraph({
          style: "FrontMatter",
          ...(rtl ? { bidirectional: true } : {}),
          tabStops: [{ type: TabStopType.RIGHT, position: this.width }],
          children: [
            ...this.inline([{ text }], rtl),
            ...(i || !length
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
  /** The pages before the story, each in a section of its own. */
  private frontPages() {
    const { e } = this,
      { options, pages } = e;
    const chapters = e.acts.reduce((sum, act) => sum + act.chapters.length, 0);
    const page = (list: string[], options: IParagraphOptions, before: number) =>
      list.map((text, i) =>
        this.plain(text, {
          style: "FrontMatter",
          ...options,
          ...(i ? {} : { spacing: { before } }),
        }),
      );
    const centred = { alignment: AlignmentType.CENTER };
    // The parts of a page at which these start.
    const high = pageSizes[options.page].height * point;
    return [
      options.halfTitle
        ? [
            this.plain(e.title, {
              style: "HalfTitle",
              spacing: { before: Math.round(high * 0.27) },
            }),
          ]
        : [],
      options.titlePage ? this.title(Math.round(high * 0.27)) : [],
      page(pages.copyright, {}, Math.round(high * 0.45)),
      page(pages.dedication, centred, Math.round(high * 0.22)),
      page(pages.epigraph, centred, Math.round(high * 0.22)),
      options.contents && (chapters > 1 || this.acts)
        ? [
            this.plain(e.words.contents, { style: "TOCHeading" }),
            // Word fills in the page numbers when it updates the contents.
            new TableOfContents(e.words.contents, {
              hyperlink: true,
              headingStyleRange: this.acts ? "1-2" : "1-1",
              ...(afterStory(e).length
                ? {
                    stylesWithLevels: [
                      new StyleLevel("Front Matter Heading", 1),
                    ],
                  }
                : {}),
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
        id: "Picture",
        name: "Picture",
        basedOn: "Normal",
        paragraph: {
          ...centred,
          // A line of fixed height would cut the picture off.
          spacing: { ...single, before: 8 * point, after: 8 * point },
        },
      },
      {
        id: "Caption",
        name: "caption",
        basedOn: "Normal",
        quickFormat: true,
        paragraph: { ...centred, spacing: { ...single, after: 12 * point } },
        run: { size: small * 2 },
      },
      {
        id: "FootnoteText",
        name: "footnote text",
        basedOn: "Normal",
        paragraph: { indent: flat, spacing: single },
        run: { size: Math.min(20, small * 2) },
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
        id: "HalfTitle",
        name: "Half Title",
        basedOn: "FrontMatter",
        paragraph: centred,
        run: { size: look.chapter * 2 },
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
    const { rtl } = this.e;
    return new Header({
      children: [
        new Paragraph({
          style: "Header",
          ...(rtl ? { bidirectional: true } : {}),
          alignment: rtl ? AlignmentType.LEFT : AlignmentType.RIGHT,
          children: [
            ...this.inline([{ text: manuscriptHeader(this.e) }], rtl),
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
        top: this.margin,
        bottom: this.margin,
        left: this.margin,
        right: this.margin,
        header: Math.round(this.margin / 2),
        footer: Math.round(this.margin / 2),
      },
    };
    // Each chapter counts its notes from one.
    const footnoteProperties = { restart: NoteNumberRestart.EACH_SECTION };
    const only = manuscript && single(e);
    const text = this.text(only);
    const sections: ISectionOptions[] = [];
    if (manuscript) {
      const first = this.manuscriptPage();
      sections.push({
        properties: { page, titlePage: true, footnoteProperties },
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
          footnoteProperties,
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
      cs: ["Arial", "Courier New"].includes(look.font)
        ? look.font
        : "Times New Roman",
      ...(eastAsia ? { eastAsia } : {}),
    };
    const head = e.options.heading;
    const heading = (
      size: number,
      before: number,
      after: number,
      more: object = {},
      bold = false,
      alignment: Look["align"] | "center" = AlignmentType.CENTER,
    ) => ({
      basedOn: "Normal",
      next: manuscript ? "BodyText" : "FirstParagraph",
      quickFormat: true,
      paragraph: {
        alignment,
        keepNext: true,
        keepLines: true,
        spacing: { before, after },
        ...more,
      },
      run: { font, size: size * 2, color: "000000", bold, italics: false },
    });
    const place = head === "left" ? AlignmentType.LEFT : AlignmentType.CENTER;
    const above = Math.round(
        height * point * (manuscript ? 2.5 : 1.2) * (72 / 842),
      ),
      below = manuscript ? 24 * point : 0.6 * inch;
    const chapter = heading(
      look.chapter,
      above,
      below,
      // Below a number, a name may not start another page.
      head === "numbered" ? {} : { pageBreakBefore: true },
      head === "left" && !manuscript,
      place,
    );
    // Shown in capitals, but still written the way the writer did.
    if (head === "capitals") Object.assign(chapter.run, { allCaps: true });
    const beside = (id: string, name: string, more: object) => ({
      ...chapter,
      id,
      name,
      paragraph: { ...chapter.paragraph, ...more },
    });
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
        paragraphStyles: [
          ...this.styles(),
          {
            ...beside("ChapterNumber", "Chapter Number", {
              pageBreakBefore: true,
              spacing: { before: above, after: manuscript ? 0 : 12 * point },
            }),
            run: { ...chapter.run, size: look.inner * 2 },
          },
          beside("FrontMatterHeading", "Front Matter Heading", {
            pageBreakBefore: true,
            outlineLevel: 0,
          }),
        ],
      },
      // Keeps a line that ends with a break from being stretched.
      compatibility: { doNotExpandShiftReturn: true },
      numbering: {
        config: [...this.numbering].map(([reference, levels]) => ({
          reference,
          levels,
        })),
      },
      ...(this.notes.length
        ? {
            footnotes: Object.fromEntries(
              this.notes.map((note, i) => [i + 1, note]),
            ),
          }
        : {}),
      ...(this.comments.length
        ? { comments: { children: this.comments } }
        : {}),
      sections,
    });
    return Packer.toBuffer(document);
  }
}
export const docxFile = (e: Edition): Promise<Buffer> => new Writer(e).make();
