import {
  inlineText,
  isRun,
  type Align,
  type Block,
  type Inline,
  type Style,
  type Table,
} from "../../shared/doc.ts";
import type { PageSize } from "../../shared/exports.ts";
import { printed, webLinks, type Edition } from "./edition.ts";
import { readsRtl } from "./language.ts";
import { Press, type Line } from "./press.ts";

// A manuscript as a PDF book: title page, contents with page numbers, chapters
// that open on a new page, running headers and bookmarks.

type Measures = {
  side: number;
  top: number;
  bottom: number;
  size: number;
  /** From one baseline to the next. */
  lead: number;
};
const measures: Record<PageSize, Measures> = {
  a4: { side: 85, top: 86, bottom: 80, size: 12, lead: 18 },
  letter: { side: 85, top: 80, bottom: 76, size: 12, lead: 18 },
  a5: { side: 48, top: 56, bottom: 56, size: 10.5, lead: 15 },
  trade: { side: 52, top: 60, bottom: 60, size: 11, lead: 15.5 },
};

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

const plain = (text: string, style: Style = {}): Inline[] => [
  { text, ...style },
];

class Book {
  private e: Edition;
  readonly press: Press;
  private m: Measures;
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
  private fresh = true;

  constructor(e: Edition) {
    this.e = e;
    this.m = measures[e.options.page];
    this.press = new Press({
      page: e.options.page,
      base: "serif",
      language: e.language,
      title: e.title,
      author: e.author,
      date: e.date,
    });
  }
  private get floor() {
    return this.press.height - this.m.bottom;
  }
  private get column(): Column {
    return {
      left: this.m.side,
      width: this.press.width - 2 * this.m.side,
      loose: false,
    };
  }
  private turn(bare = false) {
    this.press.doc.addPage();
    if (bare) this.bare.add(this.pages);
    this.pages++;
    this.y = this.m.top;
    this.gap = 0;
    this.fresh = true;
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
  /** Prints lines, never leaving one alone at either end of a page. */
  private print(lines: Line[], left: number, lead: number, after?: () => void) {
    let at = 0;
    while (at < lines.length) {
      const room = Math.floor((this.floor - this.y + 0.01) / lead),
        rest = lines.length - at;
      let count = Math.min(room, rest);
      if (count < rest) {
        if (rest - count < 2) count = rest - 2;
        if (count < 2 && !(this.fresh && count > 0)) count = 0;
        if (!count && this.fresh) count = Math.max(1, Math.min(room, rest));
      }
      for (let i = 0; i < count; i++) {
        // The baseline stands so that letters are centred in their line.
        this.press.draw(
          lines[at++],
          left,
          this.y + lead * 0.5 + lines[at - 1].size * 0.35,
        );
        this.y += lead;
        this.fresh = false;
        after?.();
        after = undefined;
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
      first || column.loose || align === "center" || align === "right";
    const broken = inline.some((part) => "br" in part);
    const lines = this.press.set(webLinks(inline), {
      width: column.width,
      size,
      align: align ?? (column.loose || broken ? undefined : "justify"),
      indent: flat ? 0 : size * 1.5,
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
    const own = size * (level === 1 ? 1.25 : level === 2 ? 1.12 : 1);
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
    const [line] = this.press.set(plain("⁂"), {
      width: column.width,
      size: size * 1.1,
      align: "center",
    });
    // At the end of a page the sign has to show, or nobody sees the break.
    this.need(lead * 2);
    this.space(lead * 0.75);
    this.print([line], column.left, lead);
    this.gap = lead * 0.75;
  }

  /** Prints blocks. `depth` is added to the level of headings. */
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
        // Pictures arrive with the export builder. Their description stays.
        case "image":
          if (b.alt)
            this.paragraph(plain("[" + b.alt + "]", { italic: true }), column);
          break;
      }
      first = b.type === "heading" || b.type === "break";
    }
  }

  // Tables

  private table(table: Table, column: Column) {
    const { size, lead } = this.m,
      pad = size * 0.4,
      small = size * 0.92,
      tall = small * 1.35;
    // Where each cell stands, with room kept for those that span rows.
    type Box = { col: number; span: number; rows: number; text: Inline[] };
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
          text: cellInline(cell.blocks, cell.header),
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
      for (const { col, span, text } of row)
        if (span === 1) {
          const [line] = this.press.set(text, { width: 1e6, size: small });
          wish[col] = Math.max(
            wish[col],
            Math.min(line.width + 2 * pad + 1, column.width * 0.6),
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
            lines: this.press.set(box.text, {
              width: Math.max(size, width - 2 * pad),
              size: small,
              rtl: readsRtl(inlineText(box.text), this.e.rtl),
            }),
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
      this.need(height);
      if (this.y + height > this.floor) this.tallRow(cells, tall, pad);
      else {
        for (const c of cells) {
          const top =
            this.y + heights.slice(0, c.row).reduce((a, b) => a + b, 0);
          const deep = heights
            .slice(c.row, c.row + c.rows)
            .reduce((a, b) => a + b, 0);
          this.frame(c.x, top, c.width, deep);
          c.lines.forEach((line, i) =>
            this.press.draw(
              line,
              c.x + pad,
              top + pad + tall * (i + 0.5) + small * 0.35,
            ),
          );
        }
        this.y += height;
        this.fresh = false;
      }
      r = end;
    }
    this.gap = lead * 0.75;
  }
  /** A row that is higher than a page goes on over several. */
  private tallRow(
    cells: { x: number; width: number; lines: Line[] }[],
    tall: number,
    pad: number,
  ) {
    const most = cells.reduce((n, c) => Math.max(n, c.lines.length), 0);
    for (let at = 0; at < most;) {
      const room = Math.max(
        1,
        Math.floor((this.floor - this.y - 2 * pad) / tall),
      );
      const count = Math.min(room, most - at);
      for (const c of cells) {
        this.frame(c.x, this.y, c.width, count * tall + 2 * pad);
        c.lines
          .slice(at, at + count)
          .forEach((line, i) =>
            this.press.draw(line, c.x + pad, this.y + pad + tall * (i + 0.75)),
          );
      }
      at += count;
      this.y += count * tall + 2 * pad;
      this.fresh = false;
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

  /** Centred lines from a height, which is a part of the page. */
  private display(text: Inline[], size: number, style: Style = {}) {
    const { left, width } = this.column;
    const lines = this.press.set(text, {
      width,
      size,
      align: "center",
      rtl: readsRtl(inlineText(text), this.e.rtl),
      style,
    });
    this.print(lines, left, size * 1.3);
  }
  private frontMatter() {
    const { e, press } = this,
      { size, lead } = this.m;
    if (e.cover) {
      let image: unknown;
      try {
        image = (press.doc as any).openImage(Buffer.from(e.cover.data));
      } catch {
        this.notes.push("The cover is damaged, so it was left out.");
      }
      if (image) {
        this.turn(true);
        press.doc.image(image as Buffer, 0, 0, {
          fit: [press.width, press.height],
          align: "center",
          valign: "center",
        });
      }
    }
    this.turn(true);
    this.y = press.height * 0.3;
    this.display(plain(e.title), size * 2.1);
    if (e.author) {
      this.y += lead;
      this.display(plain(e.author), size * 1.25);
    }
    const page = (
      lines: string[],
      from: number,
      align: Align,
      style: Style = {},
    ) => {
      this.turn(true);
      this.y = press.height * from;
      for (const line of lines)
        this.print(
          press.set(plain(line, style), {
            width: this.column.width,
            size: align === "center" ? size : size * 0.85,
            align,
            rtl: readsRtl(line, e.rtl),
          }),
          this.column.left,
          align === "center" ? lead : lead * 0.85,
        );
    };
    if (e.copyright.length) page(e.copyright, 0.55, e.rtl ? "right" : "left");
    if (e.dedication.length)
      page(e.dedication, 0.3, "center", { italic: true });
  }

  // Contents

  /** Sets the contents and leaves the page numbers for the end. */
  private contents() {
    const { e, press } = this,
      { size, lead } = this.m,
      { left, width } = this.column;
    const entries: Entry[] = [];
    this.turn(true);
    this.y = press.height * 0.14;
    this.display(plain(e.words.contents), size * 1.6);
    this.y += lead * 1.5;
    const add = (name: string, level: number, target: string) => {
      const inset = level * size * 1.5;
      const lines = press.set(plain(name), {
        width: width - inset - size * 4,
        size,
        rtl: readsRtl(name, e.rtl),
        align: e.rtl ? "right" : "left",
      });
      if (!level && e.acts[0].name) this.space(lead * 0.5);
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
      press.doc.goTo(
        left,
        this.y - lines.length * lead,
        width,
        lines.length * lead,
        target,
      );
    };
    for (const [i, act] of e.acts.entries()) {
      if (act.name) add(act.name, 0, "act" + i);
      for (const chapter of act.chapters)
        add(chapter.name, act.name ? 1 : 0, "chapter" + chapter.n);
    }
    return entries;
  }

  async make() {
    const { e, press } = this,
      { size, lead } = this.m,
      { doc } = press;
    this.frontMatter();
    const chapters = e.acts.reduce((sum, act) => sum + act.chapters.length, 0);
    const entries =
      e.options.contents && (chapters > 1 || e.acts[0].name)
        ? this.contents()
        : [];
    this.body = this.pages;
    const starts = new Map<string, number>();
    /** Which name the header of a page shows. */
    const running: string[] = [];
    const land = (target: string) => {
      starts.set(target, this.pages - 1);
      doc.addNamedDestination(target, "XYZ", 0, 0, null as never);
    };
    const { outline } = doc;
    for (const [i, act] of e.acts.entries()) {
      let shelf = outline;
      if (act.name) {
        this.turn(true);
        land("act" + i);
        shelf = outline.addItem(act.name, { expanded: true }) as typeof outline;
        this.y = press.height * 0.33;
        this.display(plain(act.name), size * 1.9);
      }
      for (const chapter of act.chapters) {
        this.turn(true);
        const from = this.pages - 1;
        land("chapter" + chapter.n);
        shelf.addItem(chapter.name);
        this.y = press.height * 0.17;
        this.display(plain(chapter.name), size * 1.6);
        this.y += lead * 2;
        for (const [j, { title, blocks }] of printed(chapter, e).entries()) {
          if (title) this.heading(plain(title), this.column, 2);
          else if (j) this.breakLine(this.column);
          this.flow(blocks, this.column);
        }
        for (let page = from; page < this.pages; page++)
          running[page] = chapter.name;
      }
    }

    // Everything has its page now: write headers, numbers and the contents.
    const small = size * 0.85,
      column = this.column;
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
      const x =
        align === "center"
          ? (press.width - line.width) / 2
          : align === "right"
            ? column.left + column.width - line.width
            : column.left;
      press.draw(line, x, y);
    };
    const short = (text: string) =>
      Array.from(text).length > 60
        ? Array.from(text).slice(0, 57).join("").trimEnd() + "…"
        : text;
    for (let page = 0; page < this.pages; page++) {
      doc.switchToPage(page);
      const inBody = page >= this.body,
        number = page - this.body + 1;
      if (inBody && (running[page] || !this.bare.has(page)))
        corner(String(number), press.height - this.m.bottom * 0.5, "center");
      if (inBody && !this.bare.has(page)) {
        // The book on the left page of a spread, the chapter on the right.
        const even = number % 2 === 0;
        corner(
          short(even ? e.title : running[page]),
          this.m.top * 0.58,
          "center",
          { italic: true },
        );
      }
    }
    for (const { page, y, target } of entries) {
      doc.switchToPage(page);
      const text = String(starts.get(target)! - this.body + 1);
      const [line] = press.set(plain(text), { width: size * 4, size });
      press.draw(
        line,
        e.rtl ? column.left : column.left + column.width - line.width,
        y + lead * 0.5 + size * 0.35,
      );
    }
    press.number(this.body);
    doc.end();
    const data = await press.done;
    return { data, notice: [...this.notes, press.notice].join(" ").trim() };
  }
}

/** The words of a table cell. Paragraphs become lines. */
function cellInline(blocks: Block[], header: boolean): Inline[] {
  const out: Inline[] = [];
  const line = (inline: Inline[], lead = "") => {
    if (out.length) out.push({ br: true });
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
      else if (b.type === "quote") walk(b.blocks, lead);
      else if (b.type === "list")
        for (const [i, item] of b.items.entries())
          walk(item, b.ordered ? b.start + i + ". " : "• ");
      else if (b.type === "table")
        for (const row of b.rows) for (const cell of row) walk(cell.blocks);
      lead = "";
    }
  };
  walk(blocks);
  return out;
}

export const bookFile = (e: Edition) => new Book(e).make();
