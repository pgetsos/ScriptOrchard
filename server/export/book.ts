import {
  inlineText,
  isRun,
  type Align,
  type Block,
  type Image,
  type Inline,
  type Note,
  type Style,
  type Table,
} from "../../shared/doc.ts";
import {
  pageSizes,
  type ExportOptions,
  type PageSize,
} from "../../shared/exports.ts";
import {
  afterStory,
  chapterHead,
  contactLines,
  described,
  manuscriptHeader,
  printed,
  roundedLength,
  sceneMark,
  single,
  webLinks,
  type Edition,
} from "./edition.ts";
import { capitals, readsRtl } from "./language.ts";
import type { Picture } from "./pictures.ts";
import { Press, type Line } from "./press.ts";

// A manuscript as a PDF: a book with title page, contents with page numbers,
// chapters that open on a new page, running headers and bookmarks. Or the
// plain pages with wide lines that agents and publishers ask for.

type Measures = {
  side: number;
  top: number;
  bottom: number;
  size: number;
  /** From one baseline to the next. */
  lead: number;
};
const books: Record<PageSize, Measures> = {
  a4: { side: 85, top: 86, bottom: 80, size: 12, lead: 18 },
  letter: { side: 85, top: 80, bottom: 76, size: 12, lead: 18 },
  a5: { side: 48, top: 56, bottom: 56, size: 10.5, lead: 15 },
  pocket: { side: 44, top: 52, bottom: 52, size: 10, lead: 14 },
  digest: { side: 48, top: 56, bottom: 56, size: 10.5, lead: 14.75 },
  trade: { side: 52, top: 60, bottom: 60, size: 11, lead: 15.5 },
};
const leads = { single: 1.2, wide: 1.65, double: 2.15 };
function measuresOf({ page, style, spacing }: ExportOptions): Measures {
  const { width } = pageSizes[page];
  const side = Math.min(72, width * 0.13);
  const m =
    style === "manuscript"
      ? { side, top: side, bottom: side, size: 12, lead: 12 * leads.double }
      : books[page];
  return spacing === "standard" ? m : { ...m, lead: m.size * leads[spacing] };
}

/** The part of the page a block may use, and what stands beside it. */
type Column = {
  left: number;
  width: number;
  /** Paragraphs with space between them and no indent, as in a list. */
  loose: boolean;
  italic?: boolean;
  /** A bullet or number for the first line that comes. */
  marker?: { text: string; left: number; width: number };
};
type Entry = {
  name: string;
  level: number;
  page: number;
  y: number;
  target: string;
};
/** A picture in a table takes the place of several lines. */
type Row = Line & { shown?: { picture: Picture; width: number; rows: number } };

const plain = (text: string, style: Style = {}): Inline[] => [
  { text, ...style },
];
class Book {
  private e: Edition;
  readonly press: Press;
  private m: Measures;
  private manuscript: boolean;
  private y = 0;
  /** Space the last block asks for below it. */
  private gap = 0;
  private pages = 0;
  /** What the writer should know about the file. */
  private notes: string[] = [];
  /** The first page of the story, once it is known. */
  private body = 0;
  /** Pages without a running header. */
  private bare = new Set<number>();
  /** The chapter that is printed now, and the one on each page. */
  private name = "";
  private running: string[] = [];
  private fresh = true;
  /** Lines of footnotes at the bottom of this page. */
  private feet: Line[] = [];
  /** Lines of footnotes that this page had no room for. */
  private carried: Line[] = [];
  private noteLines = new Map<Note, Line[]>();
  /** Pages of the cover, which count for no page number and no binding. */
  private covers = 0;

  constructor(e: Edition, preview = 0) {
    this.e = e;
    const { page, font, style } = e.options;
    this.m = measuresOf(e.options);
    this.manuscript = style === "manuscript";
    this.press = new Press({
      page,
      base: font === "standard" ? "serif" : font,
      language: e.language,
      title: e.title,
      author: e.author,
      date: e.date,
      preview,
    });
  }
  /** Where text and notes end. */
  private get base() {
    return this.press.height - this.m.bottom;
  }
  /** Where the text of this page has to end, above its notes. */
  private get floor() {
    return this.base - this.foot(this.feet.length);
  }
  private get column(): Column {
    return {
      left: this.m.side,
      width: this.press.width - 2 * this.m.side,
      loose: false,
    };
  }
  /** How far the text of a page moves away from the binding. */
  private shift(page: number) {
    if (!this.e.options.mirror || this.manuscript || page < this.covers)
      return 0;
    const right = (page - this.covers) % 2 === 0;
    return this.m.side * (right === this.e.rtl ? -0.18 : 0.18);
  }
  private turn(bare = false) {
    this.settle();
    this.press.addPage();
    this.press.offset = this.shift(this.pages);
    if (bare) this.bare.add(this.pages);
    if (this.name) this.running[this.pages] = this.name;
    this.pages++;
    this.y = this.m.top;
    this.gap = 0;
    this.fresh = true;
    // Long notes go on, but leave some lines for the text they belong to.
    this.fill(this.y + 5 * this.m.lead);
  }
  /** Makes the next page a right one, where a printed book has its openings. */
  private recto() {
    const { mirror } = this.e.options;
    if (mirror && (this.pages - this.covers) % 2) this.turn(true);
  }
  /** Leaves space above the next block, except at the top of a page. */
  private space(above: number) {
    const more = Math.max(this.gap, above);
    if (!this.fresh) this.y += more;
    this.gap = 0;
  }
  /** Starts a new page unless this much fits on the current one. */
  private need(height: number) {
    if (this.y + height <= this.floor + 0.01 || this.fresh) return false;
    this.turn();
    return true;
  }

  // Footnotes

  private get small() {
    const size = this.m.size * 0.84;
    return { size, lead: size * 1.35, gap: this.m.size };
  }
  /** Height of some lines of notes, with the rule above them. */
  private foot(lines: number) {
    const { lead, gap } = this.small;
    return lines ? lines * lead + gap : 0;
  }
  private setNote(note: Note) {
    let lines = this.noteLines.get(note);
    if (!lines) {
      const words = webLinks(note.note);
      const broken = words.some((part) => "br" in part);
      lines = this.press.set(
        [{ text: String(note.n), sup: true }, { text: "\u00a0" }, ...words],
        {
          width: this.column.width,
          size: this.small.size,
          align: broken || this.manuscript ? undefined : "justify",
          rtl: readsRtl(inlineText(words), this.e.rtl),
        },
      );
      this.noteLines.set(note, lines);
    }
    return lines;
  }
  /** Moves waiting notes to the bottom of this page, up to a height. */
  private fill(from: number) {
    if (!this.carried.length) return;
    const { lead, gap } = this.small;
    const room = Math.floor((this.base - from - gap + 0.01) / lead);
    const count = Math.max(0, room - this.feet.length);
    for (const line of this.carried.splice(0, count)) this.feet.push(line);
  }
  /** Puts notes below the text. What doesn't fit goes on the next page. */
  private take(notes: readonly Note[]) {
    if (!notes.length) return;
    for (const note of notes)
      for (const line of this.setNote(note)) this.carried.push(line);
    this.fill(this.y);
  }
  /**
   * A note starts on the page of its number, so notes that still go on from
   * earlier pages have to end first. True when that took a new page.
   */
  private wait(notes: readonly Note[]) {
    if (!notes.length || !this.carried.length) return false;
    if (this.fresh) this.fill(this.y);
    this.turn();
    return true;
  }
  /** Lines that notes need at least on the page with their numbers. */
  private least(notes: readonly Note[]) {
    let lines = 0;
    for (const [i, note] of notes.entries()) {
      const { length } = this.setNote(note);
      lines += i < notes.length - 1 ? length : Math.min(2, length);
    }
    return lines;
  }
  /** Draws the notes of a page that is finished. */
  private settle() {
    if (!this.feet.length) return;
    const { lead, gap } = this.small,
      { left, width } = this.column;
    let y = this.base - this.feet.length * lead;
    const rule = width * 0.25;
    this.press.rule(
      this.e.rtl ? left + width - rule : left,
      y - gap * 0.45,
      rule,
    );
    for (const line of this.feet) {
      this.press.draw(line, left, y + lead * 0.5 + line.size * 0.35);
      y += lead;
    }
    this.feet = [];
  }
  /** Finishes the notes of a chapter. The next one starts on a new page. */
  private lastNotes() {
    while (this.carried.length) this.turn();
  }

  // Text

  /** How many lines fit on this page together with their notes. */
  private fitting(lines: Line[], at: number, lead: number) {
    let feet = this.feet.length,
      count = 0;
    for (let i = at; i < lines.length; i++) {
      const y = this.y + (count + 1) * lead - 0.01,
        { notes } = lines[i];
      if (y + this.foot(feet) > this.base) break;
      if (notes.length) {
        // Earlier notes come first, and a note starts below its number.
        if (this.carried.length) break;
        if (y + this.foot(feet + this.least(notes)) > this.base) break;
        for (const note of notes) feet += this.setNote(note).length;
      }
      count++;
      if (y + this.foot(feet) > this.base) break;
    }
    return count;
  }
  /** Prints lines, never leaving one alone at either end of a page. */
  private print(lines: Line[], left: number, lead: number) {
    let at = 0;
    while (at < lines.length) {
      if (this.wait(lines[at].notes)) continue;
      const room = this.fitting(lines, at, lead),
        rest = lines.length - at;
      let count = room;
      if (count < rest) {
        if (rest - count < 2) count = rest - 2;
        if (count < 2 && !(this.fresh && count > 0)) count = 0;
        if (!count && this.fresh) count = Math.max(1, room);
      }
      for (let i = 0; i < count; i++) {
        const line = lines[at++];
        // The baseline stands so that letters are centred in their line.
        this.press.draw(line, left, this.y + lead * 0.5 + line.size * 0.35);
        this.y += lead;
        this.fresh = false;
        this.take(line.notes);
      }
      if (at < lines.length) this.turn();
    }
  }

  private paragraph(
    inline: Inline[],
    column: Column,
    { align, first = true }: { align?: Align; first?: boolean } = {},
  ) {
    const { size, lead } = this.m,
      { rtl: book } = this.e;
    const rtl = readsRtl(inlineText(inline), book);
    const flat =
      (first && !this.manuscript) ||
      column.loose ||
      align === "center" ||
      align === "right";
    const broken = inline.some((part) => "br" in part);
    const lines = this.press.set(webLinks(inline), {
      width: column.width,
      size,
      align:
        align ??
        (column.loose || broken || this.manuscript ? undefined : "justify"),
      indent: flat ? 0 : size * (this.manuscript ? 3 : 1.5),
      rtl,
      ...(column.italic ? { style: { italic: true } } : {}),
    });
    this.space(column.loose ? lead * 0.25 : 0);
    if (lines.length < 3) this.need(lines.length * lead);
    this.mark(column, lead);
    this.print(lines, column.left, lead);
  }
  /** Draws the bullet that waits for a first line. */
  private mark(column: Column, lead: number) {
    const { marker } = column;
    if (!marker) return;
    delete column.marker;
    this.need(lead);
    const [line] = this.press.set(plain(marker.text), {
      width: marker.width,
      size: this.m.size,
      align: this.e.rtl ? "left" : "right",
    });
    this.press.draw(
      line,
      marker.left,
      this.y + lead * 0.5 + this.m.size * 0.35,
    );
  }
  private heading(
    inline: Inline[],
    column: Column,
    level: number,
    align?: Align,
  ) {
    const { size, lead } = this.m;
    const own =
      size *
      (this.manuscript ? 1 : level === 1 ? 1.25 : level === 2 ? 1.12 : 1);
    const lines = this.press.set(webLinks(inline), {
      width: column.width,
      size: own,
      align: align ?? "center",
      rtl: readsRtl(inlineText(inline), this.e.rtl),
      style: level === 3 ? { italic: true } : { bold: true },
    });
    const tall = own * 1.35;
    // Two lines of what follows stay with the heading.
    this.need(lead * 3 + lines.length * tall);
    this.space(lead);
    this.mark(column, tall);
    this.print(lines, column.left, tall);
    this.gap = lead * 0.5;
  }
  private breakLine(column: Column) {
    const { size, lead } = this.m;
    let sign: string = sceneMark(this.e);
    const between = this.manuscript ? 0 : lead * 0.75;
    if (sign === "space") {
      if (!this.fresh && this.y + lead * 4 <= this.floor) {
        this.gap = Math.max(this.gap, lead * 1.5);
        return;
      }
      // Between two pages nobody would see an empty space.
      sign = "* * *";
    }
    // At the end of a page the sign has to show, or nobody sees the break.
    this.need(lead * 2);
    this.space(between);
    if (sign === "line") {
      const width = column.width * 0.2;
      this.press.rule(
        column.left + (column.width - width) / 2,
        this.y + lead * 0.5,
        width,
      );
      this.y += lead;
      this.fresh = false;
    } else {
      const [line] = this.press.set(plain(sign), {
        width: column.width,
        size: sign === "⁂" ? size * 1.1 : size,
        align: "center",
      });
      this.print([line], column.left, lead);
    }
    this.gap = between;
  }
  /** The picture of an image, unless its data turns out to be broken. */
  private shown(image: Image) {
    const picture = this.e.picture(image);
    if (picture && this.press.open(picture)) return picture;
    if (picture) this.e.leftOut.set(image.src, "damaged");
  }
  /** Blocks with words in place of broken pictures. */
  private showable(blocks: Block[]): Block[] {
    return blocks.flatMap((b) =>
      b.type === "image" && !this.shown(b) ? described(b) : [b],
    );
  }
  private image(image: Image, column: Column) {
    const { e, press } = this,
      { size, lead } = this.m;
    const picture = this.shown(image);
    if (!picture) return this.flow(described(image), column);
    const { percent = 100, align = "center", caption = [] } = image;
    const lines = inlineText(caption).trim()
      ? press.set(webLinks(caption), {
          width: column.width,
          size: size * 0.9,
          align,
          rtl: readsRtl(inlineText(caption), e.rtl),
        })
      : [];
    const tall = size * 1.22,
      // The first lines of the caption stay with the picture.
      below = lines.length ? Math.min(3, lines.length) * tall + lead * 0.3 : 0;
    let width = (column.width * percent) / 100,
      height = (width * picture.height) / picture.width;
    const shrink = (most: number) => {
      if (height <= most) return;
      width *= most / height;
      height = most;
    };
    shrink(this.base - this.m.top - below);
    this.need(Math.max(this.gap, lead * 0.5) + height + below);
    this.space(lead * 0.5);
    // On a new page only long notes from the one before can be in the way.
    shrink(Math.max(lead * 3, this.floor - this.y - below));
    this.mark(column, lead);
    const free = column.width - width;
    press.picture(
      picture,
      column.left +
        (align === "left" ? 0 : align === "right" ? free : free / 2),
      this.y,
      width,
      height,
    );
    this.y += height;
    this.fresh = false;
    if (lines.length) {
      this.y += lead * 0.3;
      this.print(lines, column.left, tall);
    }
    this.gap = lead * 0.75;
  }

  /** Prints blocks. Headings below the third level look like the third. */
  private flow(blocks: Block[], column: Column) {
    const { size, lead } = this.m;
    let first = true;
    for (const b of blocks) {
      switch (b.type) {
        case "paragraph":
          this.paragraph(b.inline, column, { align: b.align, first });
          break;
        case "heading":
          this.heading(b.inline, column, Math.min(3, b.level), b.align);
          break;
        case "break":
          this.breakLine(column);
          break;
        case "quote":
          this.gap = Math.max(this.gap, lead * 0.5);
          this.flow(b.blocks, {
            ...column,
            left: column.left + size * 2,
            width: Math.max(size * 6, column.width - size * 4),
            loose: true,
          });
          this.gap = lead * 0.5;
          break;
        case "list": {
          const inset =
            size * (b.ordered && b.start + b.items.length > 99 ? 3 : 2);
          const width = Math.max(size * 6, column.width - inset);
          this.gap = Math.max(this.gap, column.marker ? 0 : lead * 0.25);
          for (const [i, item] of b.items.entries())
            this.flow(item, {
              ...column,
              left: column.left + (this.e.rtl ? 0 : inset),
              width,
              loose: true,
              marker: {
                text: b.ordered ? b.start + i + "." : "•",
                left: this.e.rtl
                  ? column.left + width + size * 0.6
                  : column.left,
                width: inset - size * 0.6,
              },
            });
          this.gap = lead * 0.5;
          break;
        }
        case "table":
          this.table(b, column);
          break;
        case "code":
          this.space(lead * 0.5);
          for (const text of b.text.split("\n")) {
            const lines = this.press.set(
              // Spaces at the start of a line are part of the code.
              plain(
                text
                  .replace(/\t/g, "    ")
                  .replace(/^ +/, (gap) => "\u00a0".repeat(gap.length)),
                { code: true },
              ),
              { width: column.width, size: size * 0.9, align: "left" },
            );
            this.print(lines, column.left, size * 1.25);
          }
          this.gap = lead * 0.5;
          break;
        case "image":
          this.image(b, column);
          break;
      }
      first = b.type === "heading" || b.type === "break";
    }
  }

  // Tables

  /** The lines of a cell. A picture takes the place of several. */
  private cell(parts: (Inline[] | Image)[], width: number, small: number) {
    const tall = small * 1.35,
      rows: Row[] = [];
    // More than half a page of picture would leave no room for its row.
    const most = Math.floor((this.base - this.m.top) / 2 / tall);
    for (const part of parts) {
      if (Array.isArray(part)) {
        for (const line of this.press.set(part, {
          width,
          size: small,
          rtl: readsRtl(inlineText(part), this.e.rtl),
        }))
          rows.push(line);
        continue;
      }
      const picture = this.shown(part)!;
      const wide = Math.min(
        (width * (part.percent ?? 100)) / 100,
        (most * tall * picture.width) / picture.height,
      );
      const count = Math.max(
        1,
        Math.ceil((wide * picture.height) / picture.width / tall),
      );
      const free = width - wide,
        { align = "center" } = part;
      const blank = { atoms: [], width: 0, extra: 0, size: small, notes: [] };
      rows.push({
        ...blank,
        x: align === "left" ? 0 : align === "right" ? free : free / 2,
        shown: { picture, width: wide, rows: count },
      });
      for (let i = 1; i < count; i++) rows.push({ ...blank, x: 0 });
    }
    return rows;
  }
  /** Draws the lines of a cell. A picture that is cut off gets smaller. */
  private fillCell(rows: Row[], left: number, top: number, small: number) {
    const tall = small * 1.35;
    for (const [i, row] of rows.entries()) {
      const { shown } = row,
        y = top + tall * i;
      if (!shown) {
        this.press.draw(row, left, y + tall * 0.5 + small * 0.35);
        continue;
      }
      const { picture } = shown;
      const height = Math.min(
        (shown.width * picture.height) / picture.width,
        (rows.length - i) * tall,
      );
      const width = (height * picture.width) / picture.height;
      this.press.picture(
        picture,
        left + row.x + (shown.width - width) / 2,
        y,
        width,
        height,
      );
    }
  }
  /** Height that these notes need on this page besides the ones it has. */
  private more(notes: readonly Note[]) {
    const { length } = this.feet;
    return this.foot(length + this.least(notes)) - this.foot(length);
  }
  private table(table: Table, column: Column) {
    const { size, lead } = this.m,
      pad = size * 0.4,
      small = size * 0.92,
      tall = small * 1.35;
    // Where each cell stands, with room kept for those that span rows.
    type Box = {
      col: number;
      span: number;
      rows: number;
      parts: (Inline[] | Image)[];
    };
    const taken: number[] = [];
    const grid = table.rows.map((row) => {
      const boxes: Box[] = [];
      let col = 0;
      for (const cell of row) {
        while (taken[col] > 0) col++;
        const box: Box = {
          col,
          span: cell.colspan,
          rows: cell.rowspan,
          parts: cellParts(this.showable(cell.blocks), cell.header),
        };
        boxes.push(box);
        for (let i = 0; i < cell.colspan; i++)
          taken[col + i] = Math.max(taken[col + i] ?? 0, cell.rowspan);
        col += cell.colspan;
      }
      for (let i = 0; i < taken.length; i++)
        taken[i] = Math.max(0, (taken[i] ?? 0) - 1);
      return boxes;
    });
    const columns = grid.reduce(
      (most, row) => row.reduce((m, b) => Math.max(m, b.col + b.span), most),
      1,
    );
    // Wide text gets more room, within limits.
    const wish = Array.from({ length: columns }, () => size * 2);
    for (const row of grid)
      for (const { col, span, parts } of row)
        if (span === 1)
          for (const part of parts) {
            const wide = Array.isArray(part)
              ? this.press.set(part, { width: 1e6, size: small })[0].width
              : column.width * 0.3;
            wish[col] = Math.max(
              wish[col],
              Math.min(wide + 2 * pad + 1, column.width * 0.6),
            );
          }
    const sum = wish.reduce((a, b) => a + b, 0);
    const widths =
      sum > column.width ? wish.map((w) => (w * column.width) / sum) : wish;
    const edges = [0];
    for (const width of widths) edges.push(edges.at(-1)! + width);
    const total = edges[columns];
    const across = (from: number, to: number) => edges[to] - edges[from];
    const left = column.left + (column.width - total) / 2;

    this.space(lead * 0.5);
    for (let r = 0; r < grid.length;) {
      // Rows that share a cell stay together.
      let end = r + 1;
      for (let i = r; i < end && i < grid.length; i++)
        for (const box of grid[i])
          end = Math.max(end, Math.min(grid.length, i + box.rows));
      const cells = grid.slice(r, end).flatMap((row, i) =>
        row.map((box) => {
          const width = across(box.col, box.col + box.span);
          return {
            ...box,
            row: i,
            // In a right-to-left book the first column is on the right.
            x:
              left +
              (this.e.rtl
                ? total - across(0, box.col) - width
                : across(0, box.col)),
            width,
            lines: this.cell(box.parts, Math.max(size, width - 2 * pad), small),
          };
        }),
      );
      const heights = Array.from({ length: end - r }, () => tall + 2 * pad);
      for (const c of cells)
        if (c.rows === 1)
          heights[c.row] = Math.max(
            heights[c.row],
            c.lines.length * tall + 2 * pad,
          );
      for (const c of cells) {
        if (c.rows === 1) continue;
        const last = Math.min(heights.length, c.row + c.rows);
        const have = heights.slice(c.row, last).reduce((a, b) => a + b, 0);
        heights[last - 1] += Math.max(
          0,
          c.lines.length * tall + 2 * pad - have,
        );
      }
      const height = heights.reduce((a, b) => a + b, 0);
      const notes = cells.flatMap((c) => c.lines.flatMap((line) => line.notes));
      while (this.wait(notes));
      this.need(height + this.more(notes));
      if (this.y + height > this.floor) this.tallRow(cells, small, pad);
      else {
        for (const c of cells) {
          const top =
            this.y + heights.slice(0, c.row).reduce((a, b) => a + b, 0);
          const deep = heights
            .slice(c.row, c.row + c.rows)
            .reduce((a, b) => a + b, 0);
          this.frame(c.x, top, c.width, deep);
          this.fillCell(c.lines, c.x + pad, top + pad, small);
        }
        this.y += height;
        this.fresh = false;
        this.take(notes);
      }
      r = end;
    }
    this.gap = lead * 0.75;
  }
  /** A row that is higher than a page goes on over several. */
  private tallRow(
    cells: { x: number; width: number; lines: Row[] }[],
    small: number,
    pad: number,
  ) {
    const tall = small * 1.35;
    const most = cells.reduce((n, c) => Math.max(n, c.lines.length), 0);
    for (let at = 0; at < most;) {
      const part = (count: number) =>
        cells.map(({ lines }) => lines.slice(at, at + count));
      const notesIn = (count: number) =>
        part(count).flatMap((lines) => lines.flatMap((line) => line.notes));
      const room = Math.floor((this.floor - this.y - 2 * pad) / tall);
      let count = Math.max(1, Math.min(room, most - at));
      while (
        count > 1 &&
        count * tall + 2 * pad + this.more(notesIn(count)) >
          this.floor - this.y + 0.01
      )
        count--;
      // A picture stays whole if there is another way.
      let whole = count;
      for (let i = whole; i-- > 1;)
        if (
          part(whole).some((lines) => {
            const shown = lines[i]?.shown;
            return shown && i + shown.rows > whole;
          })
        )
          whole = i;
      if (part(whole).some(([line]) => (line?.shown?.rows ?? 0) > whole)) {
        if (!this.fresh) {
          this.turn();
          continue;
        }
      } else count = whole;
      const notes = notesIn(count);
      if (this.wait(notes)) continue;
      for (const [i, lines] of part(count).entries()) {
        const { x, width } = cells[i];
        this.frame(x, this.y, width, count * tall + 2 * pad);
        this.fillCell(lines, x + pad, this.y + pad, small);
      }
      at += count;
      this.y += count * tall + 2 * pad;
      this.fresh = false;
      this.take(notes);
      if (at < most) this.turn();
    }
  }
  private frame(x: number, y: number, width: number, height: number) {
    this.press.rule(x, y, width);
    this.press.rule(x, y + height, width + 0.5);
    this.press.rule(x, y, 0.5, height);
    this.press.rule(x + width, y, 0.5, height);
  }

  // Pages with little on them

  /** Lines in the middle of the page, or where reading starts. */
  private display(
    text: string,
    size: number,
    { align = "center", ...style }: Style & { align?: Align } = {},
  ) {
    const { left, width } = this.column;
    const rtl = readsRtl(text, this.e.rtl);
    const lines = this.press.set(plain(text, style), {
      width,
      size,
      align: align === "left" && rtl ? "right" : align,
      rtl,
    });
    this.print(lines, left, size * 1.3);
  }
  private frontMatter() {
    const { e, press } = this,
      { size, lead } = this.m,
      { cover, pages } = e;
    if (cover && press.open(cover)) {
      this.turn(true);
      this.covers = 1;
      const scale = Math.min(
        press.width / cover.width,
        press.height / cover.height,
      );
      const width = cover.width * scale,
        height = cover.height * scale;
      press.offset = 0;
      press.picture(
        cover,
        (press.width - width) / 2,
        (press.height - height) / 2,
        width,
        height,
      );
      if (e.options.mirror) {
        this.covers = 2;
        this.turn(true);
      }
    } else if (cover)
      this.notes.push("The cover is damaged, so it was left out.");
    if (e.options.halfTitle) {
      this.recto();
      this.turn(true);
      this.y = press.height * 0.3;
      this.display(e.title, size * 1.5);
    }
    if (e.options.titlePage) {
      this.recto();
      this.turn(true);
      this.y = press.height * 0.3;
      this.display(e.title, size * 2.1);
      if (e.author) {
        this.y += lead;
        this.display(e.author, size * 1.25);
      }
    }
    const page = (
      lines: string[],
      from: number,
      align: Align,
      style: (line: string) => Style = () => ({}),
    ) => {
      this.turn(true);
      this.y = press.height * from;
      for (const line of lines)
        this.print(
          press.set(plain(line, style(line)), {
            width: this.column.width,
            size: align === "center" ? size : size * 0.85,
            align,
            rtl: readsRtl(line, e.rtl),
          }),
          this.column.left,
          align === "center" ? lead : lead * 0.85,
        );
    };
    if (pages.copyright.length)
      page(pages.copyright, 0.55, e.rtl ? "right" : "left");
    if (pages.dedication.length) {
      this.recto();
      page(pages.dedication, 0.3, "center", () => ({ italic: true }));
    }
    if (pages.epigraph.length)
      page(pages.epigraph, 0.3, "center", (line) =>
        // Who said it stands upright below the words.
        /^[-–—―]/.test(line) ? {} : { italic: true },
      );
  }
  /** Who to write to, how long the book is, its title, and its writer. */
  private manuscriptPage() {
    const { e, press } = this,
      { size } = this.m,
      { left, width } = this.column;
    this.turn(true);
    const top = this.y,
      tall = size * 1.25;
    for (const text of contactLines(e))
      this.print(
        press.set(plain(text), {
          width: width * 0.62,
          size,
          rtl: readsRtl(text, e.rtl),
          align: e.rtl ? "right" : "left",
        }),
        e.rtl ? left + width * 0.38 : left,
        tall,
      );
    const [length] = press.set(plain(roundedLength(e)), {
      width: width * 0.36,
      size,
      rtl: e.rtl,
      align: e.rtl ? "left" : "right",
    });
    press.draw(
      length,
      e.rtl ? left : left + width * 0.64,
      top + tall * 0.5 + size * 0.35,
    );
    this.y = Math.max(this.y + tall * 2, press.height * 0.4);
    this.display(e.title, size);
    this.y += tall * 0.5;
    if (e.author)
      this.display((e.words.by ? e.words.by + " " : "") + e.author, size);
  }
  /** The name at the top of a chapter. */
  private opening(name: string, number?: string) {
    const { press, manuscript } = this,
      { size, lead } = this.m,
      { heading } = this.e.options;
    this.y = press.height * (manuscript ? 0.3 : 0.17);
    const align = heading === "left" ? "left" : "center";
    if (number) {
      this.display(number, manuscript ? size : size * 1.05, { align });
      this.y += lead * (manuscript ? 0 : 0.4);
    }
    if (manuscript) this.display(name, size, { align });
    else if (heading === "left")
      this.display(name, size * 1.5, { align, bold: true });
    else this.display(name, size * (heading === "capitals" ? 1.35 : 1.6));
    this.y += lead * (manuscript ? 1 : 2);
  }

  // Contents

  /** Sets the contents and leaves the page numbers for the end. */
  private contents() {
    const { e, press } = this,
      { size, lead } = this.m,
      { left, width } = this.column;
    const entries: Entry[] = [];
    this.recto();
    this.turn(true);
    this.y = press.height * 0.14;
    this.display(e.words.contents, size * 1.6);
    this.y += lead * 1.5;
    const add = (
      name: string,
      level: number,
      target: string,
      apart = false,
    ) => {
      const inset = level * size * 1.5;
      const lines = press.set(plain(name), {
        width: width - inset - size * 4,
        size,
        rtl: readsRtl(name, e.rtl),
        align: e.rtl ? "right" : "left",
      });
      if (apart) this.space(lead * 0.5);
      this.need(lines.length * lead);
      const x = e.rtl ? left + size * 4 : left + inset;
      this.print(lines, x, lead);
      entries.push({
        name,
        level,
        target,
        page: this.pages - 1,
        y: this.y - lead,
      });
      press.jump(
        left,
        this.y - lines.length * lead,
        width,
        lines.length * lead,
        target,
      );
    };
    for (const [i, act] of e.acts.entries()) {
      if (act.name) add(act.name, 0, "act" + i, true);
      for (const chapter of act.chapters)
        add(chapter.name, act.name ? 1 : 0, "chapter" + chapter.n);
    }
    for (const [i, { id, name }] of afterStory(e).entries())
      add(name, 0, id, !i);
    return entries;
  }

  /** Puts everything on its page. Returns what the writer should know. */
  layOut() {
    /** The page each part starts on. */
    const starts = new Map<string, number>();
    const entries: Entry[] = [];
    this.story(starts, entries);
    this.settle();
    this.headers();
    this.numberContents(entries, starts);
    this.press.number(this.body);
    return [...this.notes, this.press.notice].join(" ").trim();
  }
  private story(starts: Map<string, number>, entries: Entry[]) {
    const { e, press, manuscript } = this,
      { options } = e,
      { size } = this.m,
      { doc } = press;
    const only = manuscript && single(e);
    if (manuscript) this.manuscriptPage();
    else {
      this.frontMatter();
      const chapters = e.acts.reduce(
        (sum, act) => sum + act.chapters.length,
        0,
      );
      if (e.options.contents && (chapters > 1 || e.acts[0].name))
        for (const entry of this.contents()) entries.push(entry);
      this.recto();
      this.body = this.pages;
    }
    const land = (target: string) => {
      starts.set(target, this.pages - 1);
      doc.addNamedDestination(target, "XYZ", 0, 0, null as never);
    };
    const { outline } = doc;
    for (const [i, act] of e.acts.entries()) {
      let shelf = outline;
      if (act.name) {
        this.name = "";
        this.recto();
        this.turn(true);
        land("act" + i);
        shelf = outline.addItem(act.name, { expanded: true }) as typeof outline;
        this.y = press.height * 0.33;
        this.display(act.name, manuscript ? size : size * 1.9);
        this.recto();
      }
      for (const chapter of act.chapters) {
        this.name = chapter.name;
        if (only) this.y += this.m.lead;
        else this.turn(true);
        land("chapter" + chapter.n);
        shelf.addItem(chapter.name);
        if (!only) {
          const { name, number } = chapterHead(chapter, e);
          this.opening(name, number);
        }
        for (const [j, { title, blocks }] of printed(chapter, e).entries()) {
          if (title) this.heading(plain(title), this.column, 2);
          else if (j) this.breakLine(this.column);
          this.flow(blocks, this.column);
        }
        this.lastNotes();
      }
    }
    if (manuscript) return;
    for (const { id, name, text } of afterStory(e)) {
      this.name = name;
      this.turn(true);
      land(id);
      outline.addItem(name);
      this.opening(
        options.heading === "capitals" ? capitals(name, e.language) : name,
      );
      for (const line of text)
        if (line)
          this.paragraph(
            plain(line),
            { ...this.column, loose: true },
            id === "alsoBy" && options.heading !== "left"
              ? { align: "center" }
              : {},
          );
        else this.gap = this.m.lead;
    }
  }

  // Everything has its page now: headers, numbers and the contents.

  private toPage(page: number) {
    this.press.toPage(page);
    this.press.offset = this.shift(page);
  }
  private headers() {
    const { e, press, manuscript, running } = this,
      small = this.m.size * (manuscript ? 1 : 0.85),
      { left, width } = this.column;
    const corner = (
      text: string,
      y: number,
      align: Align,
      style: Style = {},
    ) => {
      const [line] = press.set(plain(text, style), {
        width: 1e6,
        size: small,
        rtl: readsRtl(text, e.rtl),
        align: "left",
      });
      const free = width - line.width;
      press.draw(
        line,
        left + (align === "center" ? free / 2 : align === "right" ? free : 0),
        y,
      );
    };
    const short = (text: string) =>
      Array.from(text).length > 60
        ? Array.from(text).slice(0, 57).join("").trimEnd() + "…"
        : text;
    if (manuscript) {
      const text = manuscriptHeader(e);
      for (let page = 1; page < this.pages; page++) {
        this.toPage(page);
        corner(text + (page + 1), this.m.top * 0.6, e.rtl ? "left" : "right");
      }
      return;
    }
    for (let page = this.body; page < this.pages; page++) {
      this.toPage(page);
      const number = page - this.body + 1;
      if (running[page] || !this.bare.has(page))
        corner(String(number), press.height - this.m.bottom * 0.5, "center");
      if (!this.bare.has(page))
        // The book on the left page of a spread, the chapter on the right.
        corner(
          short(number % 2 ? running[page] : e.title),
          this.m.top * 0.58,
          "center",
          { italic: true },
        );
    }
  }
  private numberContents(entries: Entry[], starts: Map<string, number>) {
    const { e, press } = this,
      { size, lead } = this.m,
      { left, width } = this.column;
    for (const { page, y, target } of entries) {
      const start = starts.get(target);
      if (start === undefined) continue;
      this.toPage(page);
      const text = String(start - this.body + 1);
      const [line] = press.set(plain(text), { width: size * 4, size });
      press.draw(
        line,
        e.rtl ? left : left + width - line.width,
        y + lead * 0.5 + size * 0.35,
      );
    }
  }
}

/** What stands in a table cell: lines of text, and pictures between them. */
function cellParts(blocks: Block[], header: boolean): (Inline[] | Image)[] {
  const parts: (Inline[] | Image)[] = [];
  const line = (inline: Inline[], lead = "") => {
    let out = parts.at(-1);
    if (Array.isArray(out)) out.push({ br: true });
    else parts.push((out = []));
    if (lead) out.push({ text: lead });
    for (const part of webLinks(inline))
      out.push(isRun(part) && header ? { ...part, bold: true } : part);
  };
  const walk = (list: Block[], lead = "") => {
    for (const b of list) {
      if (b.type === "paragraph" || b.type === "heading") line(b.inline, lead);
      else if (b.type === "code")
        for (const text of b.text.split("\n"))
          line(plain(text, { code: true }), lead);
      else if (b.type === "image") {
        parts.push(b);
        if (b.caption) line(b.caption);
      } else if (b.type === "quote") walk(b.blocks, lead);
      else if (b.type === "list")
        for (const [i, item] of b.items.entries())
          walk(item, b.ordered ? b.start + i + ". " : "• ");
      else if (b.type === "table")
        for (const row of b.rows) for (const cell of row) walk(cell.blocks);
      lead = "";
    }
  };
  walk(blocks);
  return parts;
}

export async function bookFile(e: Edition) {
  const book = new Book(e),
    notice = book.layOut();
  return { data: await book.press.end(), notice };
}
/** The first pages of the same file. */
export function bookPreview(e: Edition, pages: number) {
  const book = new Book(e, pages),
    notice = book.layOut();
  return { ...book.press.preview(), notice };
}
