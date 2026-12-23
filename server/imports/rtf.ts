import {
  addText,
  inlineText,
  isDivider,
  isRun,
  safeLink,
  type Align,
  type Block,
  type Cell,
  type Image,
  type Inline,
  type List,
  type Style,
} from "../../shared/doc.ts";
import { markFor, withoutMarks } from "../../shared/marks.ts";
import { id } from "../../shared/model.ts";
import { blocksText, type Part } from "./book.ts";
import type { Findings } from "./markdown.ts";
import { mapPictures } from "./pictures.ts";
import { ImportError } from "./problem.ts";

// Reads Rich Text Format, which Scrivener keeps its documents in. It is a long
// list of switches ("\b" for bold) in nested groups. This goes through it once,
// from start to end, and never calls itself, so neither endless groups nor
// broken ones can do harm. Groups it doesn't know are skipped if the file says
// that they may be.

/** Real files hold about ten groups inside each other. */
const deepest = 1000;

/** The Windows code page of each character set a font can have. */
const charsets: Record<number, number> = {
  0: 1252,
  2: 1252,
  77: 10000,
  128: 932,
  129: 949,
  134: 936,
  136: 950,
  161: 1253,
  162: 1254,
  163: 1258,
  177: 1255,
  178: 1256,
  186: 1257,
  204: 1251,
  222: 874,
  238: 1250,
};
const pageNames: Record<number, string> = {
  874: "windows-874",
  866: "ibm866",
  932: "shift_jis",
  936: "gb18030",
  949: "euc-kr",
  950: "big5",
  10000: "macintosh",
  10007: "x-mac-cyrillic",
  28597: "iso-8859-7",
  65001: "utf-8",
};
const decoders = new Map<number, TextDecoder>();
function decoderOf(page: number) {
  let decoder = decoders.get(page);
  if (!decoder) {
    const name =
      pageNames[page] ?? (page > 1249 && page < 1259 ? "windows-" + page : "");
    decoder = new TextDecoder(name || "windows-1252");
    decoders.set(page, decoder);
  }
  return decoder;
}

type ListPlace = { ordered: boolean; level: number; id: string };
/** How a paragraph is set. Never changed, only replaced. */
type Setting = {
  align?: Align;
  list?: number;
  level: number;
  /** A list as programs wrote it before 1997. */
  old?: { ordered: boolean };
  style: number;
  outline?: number;
  table?: true;
};
const usual: Setting = { level: 0, style: 0 };

/** Collects the paragraphs of a text, of a note or of a comment. */
function paper() {
  const lines: { part: Part; list?: ListPlace }[] = [];
  let inline: Inline[] = [],
    cells: Cell[] = [],
    // Where the open cell of a table begins, and the table itself.
    cellFrom = -1,
    table: Cell[][] | undefined;
  function push(part: Part, inTable = false, list?: ListPlace) {
    if (inTable && cellFrom < 0) cellFrom = lines.length;
    if (!inTable && !cells.length) {
      cellFrom = -1;
      table = undefined;
    }
    lines.push({ part, ...(list ? { list } : {}) });
  }
  return {
    text: (words: string, style: Style) => addText(inline, words, style),
    line: () => void inline.push({ br: true }),
    /** Ends a paragraph. One without text is only space, and is left out. */
    end(make: (inline: Inline[]) => Part, inTable?: boolean, list?: ListPlace) {
      const [first] = inline;
      // A tab at the start is how people indent a paragraph.
      if (first && isRun(first)) {
        const text = first.text.trimStart();
        if (text) inline[0] = { ...first, text };
        else inline.shift();
      }
      while (inline.length) {
        const last = inline.at(-1)!;
        if (isRun(last) ? last.text.trim() : !("br" in last)) break;
        inline.pop();
      }
      if (inline.length) push(make(inline), inTable, list);
      else if (!inTable && !cells.length) table = undefined;
      inline = [];
    },
    picture: (image: Image, inTable?: boolean) => push(image, inTable),
    /** Text that stands beside the rest, such as a box. */
    add(parts: Part[]) {
      for (const part of parts) push(part);
    },
    cell() {
      const own = cellFrom < 0 ? [] : lines.splice(cellFrom);
      cellFrom = lines.length;
      cells.push({
        blocks: nested(own) as Block[],
        header: false,
        colspan: 1,
        rowspan: 1,
      });
    },
    row() {
      if (cells.length) {
        if (!table) lines.push({ part: { type: "table", rows: (table = []) } });
        table.push(cells);
      }
      cells = [];
      cellFrom = -1;
    },
    finish() {
      this.row();
      return nested(lines);
    },
  };
}
type Paper = ReturnType<typeof paper>;
/** Puts the paragraphs of lists into lists. */
function nested(lines: { part: Part; list?: ListPlace }[]): Part[] {
  const out: Part[] = [];
  let open: { list: List; place: ListPlace }[] = [];
  for (const { part, list: place } of lines) {
    if (!place) {
      open = [];
      out.push(part);
      continue;
    }
    while (open.length && open.at(-1)!.place.level > place.level) open.pop();
    const same = open.at(-1);
    if (
      same?.place.level === place.level &&
      (same.place.ordered !== place.ordered || same.place.id !== place.id)
    )
      open.pop();
    const above = open.at(-1);
    if (above?.place.level !== place.level) {
      const list: List = {
        type: "list",
        ordered: place.ordered,
        start: 1,
        items: [],
      };
      if (above) above.list.items.at(-1)!.push(list);
      else out.push(list);
      open.push({ list, place });
    }
    open.at(-1)!.list.items.push([part as Block]);
  }
  return out;
}

/** What a group is for. Those that hold no text are read for their values. */
type Purpose =
  | "text"
  | "skip"
  /** Skipped, but groups inside it can hold text. */
  | "hold"
  | "collect"
  | "fonts"
  | "colours"
  | "styles"
  | "style"
  | "lists"
  | "picture";
type Group = {
  purpose: Purpose;
  style: Style;
  set: Setting;
  font: number;
  /** How many signs stand after "\u" for programs that don't know it. */
  spare: number;
  hidden: boolean;
  deleted: boolean;
  out: Paper;
  /** Where "collect" and "picture" put their text. */
  into: string[];
  field?: { address: string[]; purpose: Purpose };
  /** The words a link or a comment belongs to. */
  quote?: string[];
  /** Pictures that can't be read were counted as part of something else. */
  quiet: boolean;
  done?: () => void;
};

const skipped = new Set(
  (
    "info header headerl headerr headerf footer footerl footerr footerf " +
    "listtext pntext nonshppict nonesttables shprslt xe tc tcn rxe objdata " +
    "filetbl private ftnsep ftnsepc ftncn aftnsep aftnsepc aftncn template"
  ).split(" "),
);
const signs: Record<string, string> = {
  tab: "\t",
  emdash: "—",
  endash: "–",
  lquote: "‘",
  rquote: "’",
  ldblquote: "“",
  rdblquote: "”",
  bullet: "•",
  emspace: "\u2003",
  enspace: "\u2002",
  qmspace: "\u2005",
  zwj: "\u200d",
  zwnj: "\u200c",
};
const sides: Record<string, Align | undefined> = {
  ql: undefined,
  qj: undefined,
  qc: "center",
  qr: "right",
};

type Options = {
  /** Whether a paragraph in the style "Title" is the title of the book. */
  titles?: boolean;
  /**
   * Links that are more than that, in files of some programs. Returns the key
   * of the note or comment that a link stands for.
   */
  special?: (address: string, words: string) => string | undefined;
};

export function readRtf(
  file: Buffer,
  found: Findings,
  { titles = false, special }: Options = {},
): Part[] {
  const { left, moved, pictures, notes, comments } = found;
  // Every byte is one letter here. What it stands for depends on the font.
  const source = file.toString("latin1");
  if (!/^\s{0,20}\{\\rtf/.test(source.slice(0, 40)))
    throw new ImportError("This file is damaged, so it can't be read.");

  let page = 1252,
    damaged = 0,
    paperWidth = 12240,
    margins = 2880;
  const fonts = new Map<number, number>(),
    white = new Set<number>(),
    styles = new Map<number, { level?: number; title?: true }>(),
    lists = new Map<number, number[]>(),
    overrides = new Map<number, number>();
  // The entry of a table that is being read.
  let font = 0,
    colours = 0,
    colour = [0, 0, 0],
    named = { n: 0, outline: undefined as number | undefined },
    list: number[] = [],
    listed = 0;

  const main = paper();
  let g: Group = {
    purpose: "text",
    style: {},
    set: usual,
    font: -1,
    spare: 1,
    hidden: false,
    deleted: false,
    out: main,
    into: [],
    quiet: false,
  };
  const stack: Group[] = [];
  /** A Scrivener note inside the text. It ends with a sign, not a group. */
  let aside: { out: Paper; note: boolean } | undefined;
  /** Text nobody was meant to see. It becomes a comment. */
  let secret = "";
  /** Bytes that have not been turned into letters. */
  let bytes = "";
  /** How many signs that repeat the last "\u" are still to come. */
  let repeated = 0;
  /** "\*" was read: the group can be skipped if its name is unknown. */
  let optional = false;
  // What comments of Word refer to, while it is read and after that.
  const quotes = new Map<string, string[]>(),
    quoted = new Map<string, string>();
  let author = "";

  const newKey = (kind: string) => kind + ++found.keys;
  function remark(out: Paper, body: string, author: string, quote = "") {
    if (!body.trim()) return;
    const key = newKey("comment");
    comments.set(key, {
      id: id(),
      quote: quote.replace(/\s+/g, " ").trim().slice(0, 300),
      body: body.trim(),
      author,
      from: 0,
      resolved: false,
    });
    out.text(markFor(key), {});
  }
  function footnote(out: Paper, parts: Part[]) {
    const key = newKey("note");
    notes.set(
      key,
      mapPictures(parts as Block[], ({ alt }) => {
        left.add("picture", 1, alt);
        return undefined;
      }),
    );
    out.text(markFor(key), {});
  }
  const target = () => aside?.out ?? g.out;
  function reveal() {
    if (!secret) return;
    const words = secret;
    secret = "";
    remark(target(), words, "Hidden text");
  }
  function say(text: string) {
    if (!text) return;
    if (g.purpose === "collect" || g.purpose === "picture") {
      g.into.push(text);
      return;
    }
    if (g.purpose === "colours") {
      for (const sign of text)
        if (sign === ";") {
          // Text on white is not highlighted.
          if (Math.min(...colour) > 244) white.add(colours);
          colours++;
          colour = [0, 0, 0];
        }
      return;
    }
    if (g.purpose !== "text" || g.deleted) return;
    if (g.hidden) {
      secret += text;
      return;
    }
    if (secret && text.trim()) reveal();
    g.quote?.push(text);
    for (const words of quotes.values())
      if (words.length < 100) words.push(text.slice(0, 300));
    target().text(withoutMarks(text), g.style);
  }
  function decode() {
    if (!bytes) return;
    const own = bytes;
    bytes = "";
    if (!/[\x80-\xff]/.test(own)) return say(own);
    const text = decoderOf(fonts.get(g.font) ?? page).decode(
      Buffer.from(own, "latin1"),
    );
    damaged += text.split("�").length - 1;
    say(text);
  }
  function placeOf({ list, level, old }: Setting): ListPlace | undefined {
    if (old) return { ordered: old.ordered, level: 0, id: "old" };
    if (!list) return;
    const kind = lists.get(overrides.get(list) ?? -1)?.[level] ?? 23;
    // 23 is a bullet and 255 is nothing at all.
    return kind === 255
      ? undefined
      : { ordered: kind !== 23, level, id: String(list) };
  }
  function endLine() {
    if (g.purpose !== "text") return;
    reveal();
    const { set } = g,
      style = styles.get(set.style),
      level =
        set.outline !== undefined && set.outline < 6
          ? set.outline + 1
          : style?.level;
    target().end(
      (inline) => {
        const words = inlineText(inline);
        if (style?.title && titles && !set.table)
          return { type: "title", text: words };
        if (isDivider(words)) return { type: "break" };
        const align = set.align ? { align: set.align } : {};
        return level
          ? { type: "heading", level, inline, ...align }
          : { type: "paragraph", inline, ...align };
      },
      set.table,
      level ? undefined : placeOf(set),
    );
  }
  /** Ends a Scrivener note that stands in the text. */
  function endAside() {
    if (!aside) return;
    endLine();
    const { out, note } = aside;
    aside = undefined;
    const parts = out.finish();
    if (note) footnote(g.out, parts);
    else remark(g.out, blocksText(parts as Block[]), "Scrivener annotation");
  }

  function open() {
    if (stack.length >= deepest)
      throw new ImportError("This file is nested too deeply to be read.");
    stack.push(g);
    g = { ...g, done: undefined };
    if (g.purpose === "styles") {
      const words: string[] = [];
      named = { n: 0, outline: undefined };
      Object.assign(g, {
        purpose: "collect",
        into: words,
        done() {
          const name = words.join("").replace(/;\s*$/, "").trim(),
            level = /^heading ([1-6])$/i.exec(name)?.[1];
          const { n, outline } = named;
          if (/^title$/i.test(name)) styles.set(n, { title: true });
          else if (level) styles.set(n, { level: Number(level) });
          else if (outline !== undefined && outline < 6)
            styles.set(n, { level: outline + 1 });
        },
      });
    }
  }
  function close() {
    if (stack.length === 1) {
      endAside();
      endLine();
    }
    const { done } = g;
    done?.();
    g = stack.pop()!;
  }
  /** Reads what follows as a text of its own, up to the end of the group. */
  function apart(finish: (parts: Part[]) => void) {
    const out = paper();
    reveal();
    const outer = g.purpose;
    Object.assign(g, {
      purpose: outer === "skip" ? "skip" : "text",
      style: {},
      set: usual,
      hidden: false,
      quote: undefined,
      out,
      done() {
        endLine();
        if (outer !== "skip") finish(out.finish());
      },
    });
  }
  function collect(finish: (words: string) => void) {
    const words: string[] = [];
    Object.assign(g, {
      purpose: "collect",
      into: words,
      done: () => finish(words.join("")),
    });
  }

  /** Starts a group with a purpose. Returns false if the word is no such. */
  function begins(word: string): boolean {
    if (g.purpose === "skip") return false;
    switch (word) {
      case "fonttbl":
        g.purpose = "fonts";
        return true;
      case "colortbl":
        g.purpose = "colours";
        return true;
      case "stylesheet":
        g.purpose = "styles";
        return true;
      case "listtable":
      case "listoverridetable":
        g.purpose = "lists";
        return true;
      // A picture in two forms, of which this is the better one.
      case "shppict":
        return true;
      case "upr":
      case "shp":
      case "shpgrp":
      case "shpinst":
      case "do":
        g.purpose = "hold";
        return true;
      case "shptxt":
      case "dptxbxtext": {
        const { out } = stack.at(-1)!;
        apart((parts) => out.add(parts));
        g.purpose = "text";
        return true;
      }
      case "object":
        left.add("object");
        g.purpose = "hold";
        g.quiet = true;
        return true;
      case "result":
      // The same words twice, here in Unicode.
      case "ud":
        g.purpose = stack.findLast((x) => x.purpose !== "hold")!.purpose;
        return true;
      case "moMath":
      case "mmath":
        left.add("equation");
        g.purpose = "skip";
        return true;
      case "pict":
        picture();
        return true;
      case "footnote": {
        if (g.purpose !== "text") return true;
        const { out } = stack.at(-1)!,
          place = aside?.out ?? out;
        apart((parts) => footnote(place, parts));
        return true;
      }
      case "field":
        g.field = { address: [], purpose: g.purpose };
        return true;
      case "fldinst":
        if (!g.field) return false;
        g.purpose = "collect";
        g.into = g.field.address;
        return true;
      case "fldrslt":
        if (g.field) result(g.field);
        return true;
      case "atrfstart":
        collect((n) => {
          if (quotes.size < 50) quotes.set(n.trim(), []);
        });
        return true;
      case "atrfend":
        collect((n) => {
          const key = n.trim(),
            words = quotes.get(key);
          if (words) quoted.set(key, words.join("").slice(0, 300));
          quotes.delete(key);
        });
        return true;
      case "atnid":
        g.purpose = "skip";
        return true;
      case "atnauthor":
        collect((name) => (author = name.trim()));
        return true;
      case "annotation": {
        if (g.purpose !== "text") return true;
        const { out } = stack.at(-1)!,
          ref: string[] = [],
          who = author;
        apart((parts) => {
          const key = ref.join("").trim();
          remark(
            out,
            blocksText(parts as Block[]),
            who || "Comment",
            quoted.get(key),
          );
          quoted.delete(key);
        });
        g.into = ref;
        return true;
      }
      case "atnref":
        g.purpose = "collect";
        return true;
      case "pn": {
        const line = stack.at(-1)!;
        g.purpose = "collect";
        g.into = [];
        g.done = () => {
          if (g.set.old) line.set = { ...line.set, old: g.set.old };
        };
        return true;
      }
    }
    if (/^(?:header|footer)[lrf]?$/.test(word)) {
      collect((words) => {
        if (/[\p{L}\p{N}]/u.test(words)) left.add("margin");
      });
      return true;
    }
    if (skipped.has(word) || optional) {
      g.purpose = "skip";
      return true;
    }
    return false;
  }
  /** The words of a field. What they are is in its other part. */
  function result({ address, purpose }: NonNullable<Group["field"]>) {
    g.purpose = purpose;
    if (purpose !== "text") return;
    const [, quoted, bare] =
      /^\s*HYPERLINK\s+(?:"([^"]{0,2000})"|([^\s"\\]{1,2000}))/i.exec(
        address.join("").slice(0, 4000),
      ) ?? [];
    const to = quoted ?? bare;
    if (!to) return;
    const link = safeLink(to);
    if (link) {
      g.style = { ...g.style, link };
      return;
    }
    const words: string[] = [],
      { out } = g;
    g.quote = words;
    g.done = () => {
      const key = special?.(to, words.join(""));
      if (key) (aside?.out ?? out).text(markFor(key), {});
    };
  }
  let shape = { width: 0, scale: 100 };
  function picture() {
    const digits: string[] = [],
      { purpose, out, set } = g;
    shape = { width: 0, scale: 100 };
    g.purpose = "picture";
    g.into = digits;
    g.done = () => {
      if (purpose !== "text" && purpose !== "hold") {
        if (!g.quiet) left.add("picture");
        return;
      }
      const data = digits.join("");
      const image = Buffer.from(
        binary || data.replace(/[^\da-f]+/gi, ""),
        binary ? "latin1" : "hex",
      );
      binary = "";
      const known = /^(?:\x89PNG|\xff\xd8\xff|RIFF)/.test(
        image.toString("latin1", 0, 4),
      );
      if (!known && g.quiet) return;
      const width = (shape.width * shape.scale) / 100,
        share = (width / Math.max(1440, paperWidth - margins)) * 100;
      const block = pictures.add(image, "", share >= 1 ? share : undefined);
      if (!block) return;
      const to = aside?.out ?? out;
      if (purpose === "text") endLineOf(to, set);
      to.picture(block, set.table);
    };
  }
  /** Text before a picture is a paragraph of its own. */
  const endLineOf = (to: Paper, set: Setting) =>
    to.end(
      (inline) => ({
        type: "paragraph",
        inline,
        ...(set.align ? { align: set.align } : {}),
      }),
      set.table,
      placeOf(set),
    );
  let binary = "";

  function mark(change: Style, on: boolean) {
    const [key] = Object.keys(change) as (keyof Style)[];
    if (!!g.style[key] === on) return;
    const { [key]: _old, ...rest } = g.style;
    g.style = on ? { ...rest, ...change } : rest;
  }
  function control(word: string, value: number | undefined) {
    const on = value !== 0,
      n = value ?? 0;
    // Tables of a file come first, and use some of the same words.
    switch (g.purpose) {
      case "skip":
        return;
      case "fonts":
        if (word === "f") font = n;
        else if (word === "fcharset" && charsets[n])
          fonts.set(font, charsets[n]);
        else if (word === "cpg") fonts.set(font, n);
        return;
      case "colours": {
        const at = ["red", "green", "blue"].indexOf(word);
        if (at >= 0) colour[at] = n;
        return;
      }
      case "lists":
        if (word === "list") list = [];
        else if (word === "levelnfc" && list.length < 9) list.push(n);
        else if (word === "listid") {
          listed = n;
          if (list.length) lists.set(n, list);
        } else if (word === "listoverride") list = [];
        else if (word === "ls") overrides.set(n, listed);
        return;
      case "picture":
        if (word === "picwgoal") shape.width = n;
        else if (word === "picscalex") shape.scale = n;
        return;
      case "collect":
        if (word === "s") named.n = n;
        else if (word === "outlinelevel") named.outline = n;
        else if (word === "pnlvlblt")
          g.set = { ...g.set, old: { ordered: false } };
        else if (word === "pnlvlbody")
          g.set = { ...g.set, old: { ordered: true } };
        else if (word === "par" || word === "line") say("\n");
        else if (signs[word]) say(signs[word]);
        return;
    }
    if (Object.hasOwn(signs, word)) return say(signs[word]);
    if (Object.hasOwn(sides, word)) {
      g.set = { ...g.set, align: sides[word] };
      return;
    }
    switch (word) {
      case "par":
      case "sect":
      case "page":
      case "nestcell":
      case "nestrow":
        return endLine();
      case "line":
      case "lbr":
        if (g.purpose === "text" && !g.hidden && !g.deleted) target().line();
        return;
      case "cell":
        endLine();
        if (g.purpose === "text") target().cell();
        return;
      case "row":
        if (g.purpose === "text") target().row();
        return;
      case "pard":
        g.set = usual;
        return;
      case "plain":
        g.style = g.style.link ? { link: g.style.link } : {};
        g.font = -1;
        g.hidden = g.deleted = false;
        return;
      case "intbl":
        g.set = { ...g.set, table: true };
        return;
      case "s":
        g.set = { ...g.set, style: n };
        return;
      case "outlinelevel":
        g.set = { ...g.set, outline: n };
        return;
      case "ls":
        g.set = { ...g.set, list: n };
        return;
      case "ilvl":
        g.set = { ...g.set, level: Math.max(0, Math.min(8, n)) };
        return;
      case "f":
        g.font = n;
        return;
      case "uc":
        g.spare = Math.max(0, Math.min(20, n));
        return;
      case "b":
        return mark({ bold: true }, on);
      case "i":
        return mark({ italic: true }, on);
      case "ulnone":
        return mark({ underline: true }, false);
      case "strike":
      case "striked":
        return mark({ strike: true }, on);
      case "super":
        mark({ sub: true }, false);
        return mark({ sup: true }, on);
      case "sub":
        mark({ sup: true }, false);
        return mark({ sub: true }, on);
      case "nosupersub":
        mark({ sup: true }, false);
        return mark({ sub: true }, false);
      case "highlight":
      case "cb":
      case "chcbpat":
        return mark({ highlight: true }, n > 0 && n < colours && !white.has(n));
      case "v":
        g.hidden = on;
        return;
      case "deleted":
        if (on && !g.deleted) left.add("deletion");
        g.deleted = on;
        return;
      case "ansicpg":
        // 0 stands for whatever the computer uses.
        if (n) page = n;
        return;
      case "mac":
        page = 10000;
        return;
      case "paperw":
        paperWidth = n;
        return;
      case "margl":
      case "margr":
        // Both sides are nearly always the same.
        margins = n * 2;
        return;
      // These two are ours: see `prepared`.
      case "scrvfn":
      case "scrvannot":
        if (g.purpose !== "text") return;
        endAside();
        aside = { out: paper(), note: word === "scrvfn" };
        return;
      case "scrvend":
        return endAside();
    }
    if (/^ul(?:d|db|w|th|dash|dashd|dashdd|wave|hwave|ldash)?$/.test(word))
      mark({ underline: true }, on);
  }

  const text = prepared(source);
  /** Whether nothing of the group has been read. */
  let fresh = false;
  let at = text.indexOf("{");
  for (const end = text.length; at < end;) {
    const c = text.charCodeAt(at);
    if (c === 0x7b) {
      decode();
      repeated = 0;
      optional = false;
      open();
      fresh = true;
      at++;
      continue;
    }
    if (c === 0x7d) {
      decode();
      repeated = 0;
      optional = false;
      close();
      at++;
      if (!stack.length) break;
      continue;
    }
    if (c === 0x0d || c === 0x0a) {
      at++;
      continue;
    }
    if (c !== 0x5c) {
      // Text, up to the next sign with a meaning.
      let to = at + 1;
      for (; to < end; to++) {
        const next = text.charCodeAt(to);
        if (
          next === 0x5c ||
          next === 0x7b ||
          next === 0x7d ||
          next === 0x0a ||
          next === 0x0d
        )
          break;
      }
      const from = Math.min(to, at + repeated);
      repeated -= from - at;
      if (from < to && g.purpose !== "skip") bytes += text.slice(from, to);
      fresh = false;
      at = to;
      continue;
    }
    const next = text.charCodeAt(at + 1);
    if (next === 0x27) {
      // A byte as two digits.
      const byte = parseInt(text.slice(at + 2, at + 4), 16);
      at += 4;
      if (repeated) repeated--;
      else if (byte >= 0 && g.purpose !== "skip")
        bytes += String.fromCharCode(byte);
      fresh = false;
      continue;
    }
    if (!isLetter(next)) {
      at += 2;
      repeated = 0;
      const sign = String.fromCharCode(next);
      if (sign === "*") {
        optional = fresh;
        continue;
      }
      if (sign === "\\" || sign === "{" || sign === "}") {
        if (g.purpose !== "skip") bytes += sign;
        continue;
      }
      decode();
      // Programs for the Mac end a paragraph with a bare line break.
      if (sign === "\n" || sign === "\r") {
        if (sign === "\r" && text[at] === "\n") at++;
        control("par", undefined);
      } else if (sign === "~") say("\u00a0");
      else if (sign === "_") say("\u2011");
      else if (sign === "-") say("\u00ad");
      continue;
    }
    decode();
    let to = at + 2;
    while (to < at + 33 && isLetter(text.charCodeAt(to))) to++;
    const word = text.slice(at + 1, to);
    let value: number | undefined;
    const digits = to;
    if (text[to] === "-") to++;
    while (to < digits + 11 && isDigit(text.charCodeAt(to))) to++;
    if (to > digits) value = Number(text.slice(digits, to)) || 0;
    if (text[to] === " ") to++;
    at = to;
    repeated = 0;
    if (word === "bin") {
      const size = Math.max(0, value ?? 0);
      if (g.purpose === "picture") binary = text.slice(at, at + size);
      at += size;
      continue;
    }
    if (word === "u") {
      say(String.fromCharCode((value ?? 0) & 0xffff));
      repeated = g.spare;
      fresh = false;
      continue;
    }
    // Only the first word of a group can say what it is for.
    const names = fresh;
    fresh = false;
    if (names && begins(word)) {
      optional = false;
      continue;
    }
    optional = false;
    control(word, value);
  }
  decode();
  // A file that stops too early still holds all the text before that.
  while (stack.length) close();
  if (damaged) moved.add("damaged", damaged);
  return main.finish();
}
const isLetter = (code: number) =>
  (code > 0x60 && code < 0x7b) || (code > 0x40 && code < 0x5b);
const isDigit = (code: number) => code > 0x2f && code < 0x3a;

/**
 * Scrivener writes its own signs into the text: "{\Scrv_fn=A note\end_Scrv_fn}"
 * for notes that stand in it, and "<$Scr_Ps::1>" where a style begins. The
 * first become switches like any other, so that notes keep their formatting.
 */
function prepared(source: string) {
  if (!source.includes("Scr")) return source;
  const colour = "\\\\{1,2}[RGB]=[\\d.]{1,12}\\s?";
  return source
    .replace(
      new RegExp(
        "\\\\?\\{\\\\{1,2}Scrv_annot\\s?\\\\{1,2}color=\\\\?\\{(?:" +
          colour +
          "){3}\\\\?\\}\\s?\\\\{1,2}text=",
        "g",
      ),
      "\\scrvannot ",
    )
    .replace(/\\?\{\\{1,2}Scrv_fn=/g, "\\scrvfn ")
    .replace(/\\{1,2}end_Scrv_(?:annot|fn)\\?\}/g, "\\scrvend ")
    .replace(/<!?\$Scr_[A-Za-z]{1,3}::\d{1,5}>/g, "");
}
