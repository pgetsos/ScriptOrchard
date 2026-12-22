import PDFDocument from "pdfkit";
import bidiFactory from "bidi-js";
import { LineBreaker } from "linebreak";
import {
  inlineLines,
  isRun,
  type Align,
  type Inline,
  type Run,
  type Style,
} from "../../shared/doc.ts";
import { pageSizes, type PageSize } from "../../shared/exports.ts";
import {
  face,
  familyOrder,
  fontPath,
  type Face,
  type FamilyName,
  type FontName,
} from "./fonts.ts";

// Sets lines of text for PDF files. pdfkit writes the file and embeds fonts,
// but its own text layout knows one font per line and one direction. Here each
// word gets the first font that has its letters, lines break where Unicode
// allows it, and right-to-left text is put in order.

const bidi = bidiFactory();

/** What fontkit gives for a font, as far as it is used here. */
type Outline = {
  unitsPerEm: number;
  hasGlyphForCodePoint(code: number): boolean;
  layout(
    text: string,
    features?: string[],
    script?: string,
    language?: string,
    direction?: "ltr" | "rtl",
  ): {
    glyphs: { id: number; advanceWidth: number; codePoints: number[] }[];
    positions: { xAdvance: number; xOffset: number; yOffset: number }[];
  };
};
/** pdfkit's embedded font. These parts are not in its type definitions. */
type Embedded = {
  id: string;
  font: Outline;
  scale: number;
  subset: { includeGlyph(id: number): number };
  widths: number[];
  unicode: number[][];
  ref(): unknown;
};
type Inside = {
  _font: Embedded;
  addContent(data: string): void;
  page: { fonts: Record<string, unknown> };
};

// Parsing a font of ten megabytes takes a moment, so each is opened once.
const outlines = new Map<FontName, Outline>();

const cjk =
  /[\u1100-\u11ff\u2e80-\u9fff\ua960-\ua97f\uac00-\ud7ff\uf900-\ufaff\ufe30-\ufe4f\uff00-\uffef]|[\ud840-\ud888][\udc00-\udfff]/;
// Characters that show nothing themselves and need no glyph.
const invisible = /\p{Default_Ignorable_Code_Point}/u;
const picture = /\p{Emoji_Presentation}|\ufe0f|\u20e3/u;
const needsOrder =
  /[\u0590-\u08ff\u200f\u202b\u202e\u2067\ufb1d-\ufdff\ufe70-\ufefc]/;
const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });
// These scripts have no spaces between words, and only a dictionary knows
// where one ends.
const unspaced =
  /[\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]+/gu;
const wordSegmenter = new Intl.Segmenter(undefined, { granularity: "word" });

// Longer runs of letters are no words. They are cut into pieces of this size.
const longest = 200;

const n = (value: number) => String(Math.round(value * 1000) / 1000);

/** Letters of one font, ready to be written. Widths are for 1000 units. */
type Shaped = {
  font: Embedded;
  stroke: boolean;
  slant: boolean;
  width: number;
  /** Pieces of a TJ operator, each with its height above the line. */
  parts: { rise: number; show: string }[];
};

/** A part of a line that is set in one style. */
type Atom = {
  text: string;
  style: Style;
  size: number;
  rise: number;
  level: number;
  space: boolean;
  /** A line can end after it. */
  end: boolean;
  /** Can grow when a line is justified. */
  grows: boolean;
  shaped: Shaped[];
  width: number;
};
export type Line = {
  atoms: Atom[];
  /** Width without the spaces at the end. */
  width: number;
  /** Added after each part that can grow. */
  extra: number;
  /** Distance from the left edge of the column. */
  x: number;
  size: number;
};
/** A box under, over or behind a stretch of a line. */
type Bar = {
  from: number;
  to: number;
  top: number;
  tall: number;
  link: string;
};
export type Setting = {
  width: number;
  size: number;
  /** Lines start where reading starts, unless this says otherwise. */
  align?: Align;
  /** First-line indent. */
  indent?: number;
  rtl?: boolean;
  style?: Style;
};

export class Press {
  readonly doc: PDFKit.PDFDocument;
  readonly missing = new Set<string>();
  readonly done: Promise<Buffer>;
  readonly width: number;
  readonly height: number;
  private base: "serif" | "mono";
  private order: ReturnType<typeof familyOrder>;
  private language: string;
  private fonts = new Map<FontName, Embedded>();
  private chosen = new Map<string, FamilyName | undefined>();
  private words = new Map<string, Shaped[]>();
  /** What the Chinese characters of this paragraph belong to. */
  private near: "" | "japanese" | "korean" = "";

  constructor({
    page,
    base,
    language,
    title,
    author,
    date,
  }: {
    page: PageSize;
    base: "serif" | "mono";
    language: string;
    title: string;
    author: string;
    date: Date;
  }) {
    this.base = base;
    this.language = language;
    this.order = familyOrder(base, language);
    this.width = pageSizes[page].width;
    this.height = pageSizes[page].height;
    this.doc = new PDFDocument({
      size: [this.width, this.height],
      margin: 0,
      bufferPages: true,
      autoFirstPage: false,
      // The built-in fonts are never used. This stops pdfkit from loading one.
      font: fontPath(base),
      lang: language,
      displayTitle: true,
      pdfVersion: "1.7",
      info: {
        Title: title,
        ...(author ? { Author: author } : {}),
        Creator: "Script Orchard",
        CreationDate: date,
      },
    });
    const out: Buffer[] = [];
    this.done = new Promise((resolve, reject) => {
      this.doc.on("data", (part: Buffer) => out.push(part));
      this.doc.on("error", reject);
      this.doc.on("end", () => resolve(Buffer.concat(out)));
    });
    // Whoever waits gets the error. Until then it is not an unhandled one.
    this.done.catch(() => {});
  }
  private get inside() {
    return this.doc as unknown as Inside;
  }

  // Choosing fonts

  private embedded(name: FontName): Embedded {
    let font = this.fonts.get(name);
    if (!font) {
      this.doc.font((outlines.get(name) as never) ?? fontPath(name));
      font = this.inside._font;
      outlines.set(name, font.font);
      this.fonts.set(name, font);
    }
    return font;
  }
  /** The first family that has every visible character of a letter. */
  private family(
    letter: string,
    base: FamilyName,
    eastern: boolean,
  ): FamilyName | undefined {
    const key = base + (eastern ? "+" : "-") + this.near + letter;
    if (this.chosen.has(key)) return this.chosen.get(key);
    const codes = Array.from(letter)
      .filter((char) => !invisible.test(char))
      .map((char) => char.codePointAt(0)!);
    const { western } = this.order;
    const east = this.near
      ? [this.near, ...this.order.eastern.filter((x) => x !== this.near)]
      : this.order.eastern;
    const others = western.filter((name) => name !== base);
    const order = eastern
      ? [...east, base, ...others]
      : picture.test(letter)
        ? (["emoji", base, ...others, ...east] as const)
        : [base, ...others, ...east];
    const found = order.find((name) => {
      const { font } = this.embedded(face(name, {}).font);
      return codes.every((code) => font.hasGlyphForCodePoint(code));
    });
    this.chosen.set(key, found);
    return found;
  }
  /** Splits a word into stretches that one family can show. */
  private stretches(text: string, base: FamilyName) {
    const first = this.embedded(face(base, {}).font).font;
    const plain = Array.from(text).every(
      (char) =>
        char.codePointAt(0)! < 0x2000 &&
        first.hasGlyphForCodePoint(char.codePointAt(0)!),
    );
    if (plain) return [{ family: base, text }];
    const out: { family: FamilyName; text: string }[] = [];
    const add = (family: FamilyName, part: string) => {
      const last = out.at(-1);
      if (last?.family === family) last.text += part;
      else out.push({ family, text: part });
    };
    // Quotes and dashes in Chinese text are as wide as its characters.
    const wide = /^zh(?:-|$)/i.test(this.language) && cjk.test(text);
    for (const { segment } of segmenter.segment(text)) {
      if (invisible.test(segment) && segment.length === 1) {
        // Joiners matter inside a word of one font only.
        const last = out.at(-1);
        if (last && /[\u200c\u200d]/.test(segment)) last.text += segment;
        continue;
      }
      const eastern = cjk.test(segment) || (wide && /[“”‘’…—]/.test(segment));
      const family = this.family(segment, base, eastern);
      if (family) {
        add(family, segment);
        continue;
      }
      // A letter with an unknown mark still shows the letter.
      for (const char of segment) {
        if (invisible.test(char)) continue;
        const own = this.family(char, base, false);
        if (own) add(own, char);
        else {
          this.missing.add(char);
          add("serif", "\ufffd");
        }
      }
    }
    return out;
  }

  // Shaping

  private glyphs(
    text: string,
    { font: name, stroke, slant }: Face,
    rtl: boolean,
  ) {
    const font = this.embedded(name);
    const { glyphs, positions } = font.font.layout(
      text,
      undefined,
      undefined,
      undefined,
      rtl ? "rtl" : undefined,
    );
    const shaped: Shaped = { font, stroke, slant, width: 0, parts: [] };
    let hex = "",
      shift = 0;
    let part: Shaped["parts"][number] | undefined;
    for (const [i, glyph] of glyphs.entries()) {
      const id = font.subset.includeGlyph(glyph.id);
      const wide = glyph.advanceWidth * font.scale,
        { xAdvance, xOffset, yOffset } = positions[i];
      font.widths[id] ??= wide;
      font.unicode[id] ??= glyph.codePoints;
      const rise = yOffset * font.scale;
      if (!part || part.rise !== rise) {
        if (part && hex) part.show += "<" + hex + ">";
        hex = "";
        part = { rise, show: "" };
        shaped.parts.push(part);
      }
      shift += xOffset * font.scale;
      if (Math.abs(shift) > 0.01) {
        if (hex) part.show += "<" + hex + ">";
        hex = "";
        part.show += n(-shift);
      }
      hex += id.toString(16).padStart(4, "0");
      // Where the next letter starts, compared with where this one ends.
      shift = (xAdvance - xOffset) * font.scale - wide;
      shaped.width += xAdvance * font.scale;
    }
    if (part && hex) part.show += "<" + hex + ">";
    if (part && Math.abs(shift) > 0.01) part.show += n(-shift);
    return shaped;
  }
  private shape(word: string, style: Style, rtl: boolean): Shaped[] {
    const text = word.replace(/[\u00ad\u200b\u2060\ufeff]/g, "");
    const look =
      (style.bold ? "b" : "") +
      (style.italic ? "i" : "") +
      (style.code ? "c" : "") +
      (rtl ? "r" : "") +
      this.near;
    const key = look + "|" + text;
    let shaped = this.words.get(key);
    if (!shaped) {
      const visible = rtl
        ? text.replace(
            /[()[\]{}<>«»‹›≤≥]/g,
            (char) => bidi.getMirroredCharacter(char) ?? char,
          )
        : text;
      shaped = this.stretches(visible, style.code ? "mono" : this.base).map(
        (part) => this.glyphs(part.text, face(part.family, style), rtl),
      );
      if (rtl) shaped.reverse();
      this.words.set(key, shaped);
    }
    return shaped;
  }

  // Breaking lines

  private atoms(line: Run[], size: number, rtl: boolean): Atom[] {
    const text = line.map((run) => run.text).join("");
    if (!text) return [];
    // Where a line may end, as the index of the character after it.
    const ends = new Set<number>();
    const breaker = new LineBreaker(text);
    for (let at = breaker.nextBreak(); at; at = breaker.nextBreak())
      ends.add(at.position);
    for (const words of text.matchAll(unspaced))
      for (const { index } of wordSegmenter.segment(words[0]))
        if (index) ends.add(words.index + index);
    const levels =
      rtl || needsOrder.test(text)
        ? bidi.getEmbeddingLevels(text, rtl ? "rtl" : "ltr").levels
        : undefined;

    const out: Atom[] = [];
    let at = 0;
    for (const { text: words, ...style } of line) {
      const small = style.sub || style.sup;
      const own = style.code && this.base === "serif" ? size * 0.92 : size;
      let from = 0;
      for (let i = 1; i <= words.length; i++) {
        const here = at + i,
          space = words[i - 1] === " ";
        if (
          i < words.length &&
          !ends.has(here) &&
          i - from < longest &&
          space === (words[i] === " ") &&
          (!levels || levels[here] === levels[here - 1])
        )
          continue;
        const part = words.slice(from, i);
        const level = levels?.[here - 1] ?? 0;
        const atom: Atom = {
          text: part,
          style,
          size: small ? own * 0.65 : own,
          rise: style.sup ? own * 0.35 : style.sub ? -own * 0.15 : 0,
          level,
          space,
          end: ends.has(here) || i - from >= longest,
          grows: space || (ends.has(here) && cjk.test(part)),
          shaped: this.shape(part, style, level % 2 === 1),
          width: 0,
        };
        atom.width = this.measure(atom);
        out.push(atom);
        from = i;
      }
      at += words.length;
    }
    return out;
  }
  private measure = (atom: Atom) =>
    (atom.shaped.reduce((sum, part) => sum + part.width, 0) * atom.size) / 1000;
  /** Cuts a word that is wider than a line between its letters. */
  private cut(atom: Atom): Atom[] {
    const letters = Array.from(segmenter.segment(atom.text), (v) => v.segment);
    if (letters.length < 2) return [atom];
    return letters.map((text, i) => {
      const part: Atom = {
        ...atom,
        text,
        end: i < letters.length - 1 || atom.end,
        shaped: this.shape(text, atom.style, atom.level % 2 === 1),
      };
      part.width = this.measure(part);
      return part;
    });
  }

  /** Text as lines of a column. */
  set(inline: Inline[], setting: Setting): Line[] {
    const { width, size, align, rtl = false } = setting;
    const out: Line[] = [];
    let indent = setting.indent ?? 0;
    for (const source of inlineLines(inline)) {
      const runs = source.filter(isRun).map((run) => ({
        ...setting.style,
        ...run,
        text: run.text.replace(/[\t\n\v\f\r]/g, " "),
      }));
      // Kana and Hangul tell which way to draw the characters around them.
      const text = runs.map((run) => run.text).join("");
      this.near = /[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(text)
        ? "japanese"
        : /\p{Script=Hangul}/u.test(text)
          ? "korean"
          : "";
      const queue = this.atoms(runs, size, rtl);
      const finish = (atoms: Atom[], last: boolean) => {
        const soft = atoms.at(-1);
        // A hyphen the writer allowed shows only where the line breaks.
        if (!last && soft?.text.endsWith("\u00ad")) {
          const hyphen = { ...soft, text: soft.text.slice(0, -1) + "-" };
          hyphen.shaped = this.shape(
            hyphen.text,
            soft.style,
            soft.level % 2 === 1,
          );
          hyphen.width = this.measure(hyphen);
          atoms[atoms.length - 1] = hyphen;
        }
        while (atoms.at(-1)?.space) atoms.pop();
        const used = atoms.reduce((sum, atom) => sum + atom.width, 0);
        const free = width - indent - used;
        let extra = 0;
        if (align === "justify" && !last && free > 0) {
          const gaps = atoms.slice(0, -1).filter((atom) => atom.grows).length;
          // A line of a few long words stays ragged.
          if (gaps && free / gaps < size * 0.9) extra = free / gaps;
        }
        const right = align === "right" || (align !== "left" && rtl);
        const side = align === "center" ? free / 2 : right && !extra ? free : 0;
        out.push({
          atoms: this.ordered(atoms),
          width: used,
          extra,
          // The indent is on the side where reading starts.
          x: Math.max(0, side) + (rtl ? 0 : indent),
          size,
        });
        indent = 0;
      };
      let line: Atom[] = [],
        used = 0,
        lastEnd = 0;
      for (let i = 0; i < queue.length; i++) {
        const atom = queue[i];
        // If the line ends here, a soft hyphen becomes one that shows.
        const hyphen = atom.text.endsWith("\u00ad") ? size * 0.65 : 0;
        if (!atom.space && used + atom.width + hyphen > width - indent + 0.01) {
          if (lastEnd) {
            // Go back to the last place where the line may end.
            const rest = line.splice(lastEnd);
            finish(line, false);
            line = rest;
            used = rest.reduce((sum, v) => sum + v.width, 0);
            lastEnd = 0;
            i--;
            continue;
          }
          // No place to break: cut the word, then fill up the line.
          const letters = this.cut(atom);
          if (letters.length > 1) {
            queue.splice(i, 1, ...letters);
            i--;
            continue;
          }
          if (line.length) {
            finish(line, false);
            line = [];
            used = 0;
          }
        }
        line.push(atom);
        used += atom.width;
        if (atom.end) lastEnd = line.length;
      }
      finish(line, true);
    }
    return out;
  }
  /** Puts the parts of a line in the order they are drawn in. */
  private ordered(atoms: Atom[]) {
    let highest = 0;
    for (const { level } of atoms) if (level > highest) highest = level;
    if (!highest) return atoms;
    const out = [...atoms];
    for (let level = highest; level > 0; level--)
      for (let from = 0; from < out.length; from++) {
        if (out[from].level < level) continue;
        let to = from;
        while (to + 1 < out.length && out[to + 1].level >= level) to++;
        for (let a = from, b = to; a < b; a++, b--)
          [out[a], out[b]] = [out[b], out[a]];
        from = to;
      }
    return out;
  }

  // Drawing

  /** Writes a line with its baseline at `y`. */
  draw(line: Line, left: number, y: number) {
    const page = this.inside.page;
    let x = left + line.x,
      text = "",
      // Letters of one font and size share an operator.
      show = "",
      state = "",
      height = "";
    const flush = () => {
      if (show) text += "[" + show + "] TJ\n";
      show = "";
    };
    const behind: Bar[] = [],
      bars: Bar[] = [],
      links: Bar[] = [];
    for (const atom of line.atoms) {
      const start = x,
        { style, size } = atom;
      for (const { font, stroke, slant, width, parts } of atom.shaped) {
        const next = [font.id, size, stroke, slant, atom.rise].join();
        if (next !== state) {
          flush();
          page.fonts[font.id] ??= font.ref();
          text +=
            `/${font.id} ${n(size)} Tf ` +
            (stroke ? `2 Tr ${n(size / 30)} w ` : "0 Tr ") +
            `1 0 ${slant ? "0.2126" : "0"} -1 ${n(x)} ${n(y)} Tm\n`;
          state = next;
        }
        for (const part of parts) {
          const rise = n(atom.rise + (part.rise * size) / 1000);
          if (rise !== height) {
            flush();
            text += rise + " Ts\n";
            height = rise;
          }
          show += part.show;
        }
        x += (width * size) / 1000;
      }
      if (line.extra && atom.grows && atom !== line.atoms.at(-1)) {
        show += n((-line.extra * 1000) / size);
        x += line.extra;
      }
      const bar = (list: Bar[], top: number, tall: number, link = "") => {
        const last = list.at(-1);
        if (
          last?.link === link &&
          last.top === y + top &&
          last.tall === tall &&
          Math.abs(last.to - start) < 0.01
        )
          last.to = x;
        else list.push({ from: start, to: x, top: y + top, tall, link });
      };
      if (style.highlight) bar(behind, -line.size * 0.85, line.size * 1.15);
      if (style.underline || style.link) bar(bars, size * 0.12, size * 0.05);
      if (style.strike) bar(bars, -size * 0.28, size * 0.05);
      if (style.link) bar(links, -size, size * 1.3, style.link);
    }
    flush();
    const boxes = (list: Bar[]) =>
      list
        .map((b) => `${n(b.from)} ${n(b.top)} ${n(b.to - b.from)} ${n(b.tall)}`)
        .map((box) => box + " re f")
        .join("\n");
    if (behind.length)
      this.inside.addContent("1 0.95 0.64 rg\n" + boxes(behind) + "\n0 g");
    if (bars.length) this.inside.addContent(boxes(bars));
    if (text) this.inside.addContent("BT\n" + text + "0 Ts ET");
    for (const { from, to, top, tall, link } of links)
      this.doc.link(from, top, to - from, tall, link);
  }
  /** A thin line. */
  rule(x: number, y: number, width: number, height = 0.5) {
    this.inside.addContent(`${n(x)} ${n(y)} ${n(width)} ${n(height)} re f`);
  }

  /** Numbers pages from the first one of the story, as i, ii, iii before it. */
  number(body: number) {
    const doc = this.doc as unknown as {
      addPageLabel(
        index: number,
        label: { style: string; start?: number },
      ): void;
    };
    if (body) doc.addPageLabel(0, { style: "lowerRoman" });
    doc.addPageLabel(body, { style: "decimal", start: 1 });
  }

  /** What to tell the writer about characters that could not be printed. */
  get notice() {
    const list = [...this.missing];
    if (!list.length) return "";
    const shown = list.slice(0, 12).join(" ");
    return (
      (list.length === 1
        ? "One character is not in the PDF fonts and shows as \ufffd: "
        : list.length +
          " characters are not in the PDF fonts and show as \ufffd: ") +
      shown +
      (list.length > 12 ? " and others" : "") +
      ". Word and EPUB files keep them."
    );
  }
}
