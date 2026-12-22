import {
  blockTags,
  decodeEntities,
  noteScan,
  scanHtml,
  tagAttributes,
} from "./text.ts";

// The one document model every export is written from. Scenes are stored as
// editor HTML or Markdown; both become the blocks below, and each format
// writes blocks. Nothing re-reads formatted text with patterns afterwards.

export type Align = "left" | "center" | "right" | "justify";
export type Style = {
  bold?: true;
  italic?: true;
  underline?: true;
  strike?: true;
  sub?: true;
  sup?: true;
  highlight?: true;
  code?: true;
  link?: string;
  lang?: string;
};
export type Run = Style & { text: string };
/** A footnote, at the place its number appears. It never holds another one. */
export type Note = {
  note: Inline[];
  id: string;
  /** Its number in the chapter. Only exports count notes. */
  n?: number;
};
/** Text, a line break inside a paragraph, or a footnote. */
export type Inline = Run | { br: true } | Note;
export type Paragraph = {
  type: "paragraph";
  inline: Inline[];
  align?: Align;
  lang?: string;
};
export type Heading = {
  type: "heading";
  level: number;
  inline: Inline[];
  align?: Align;
  lang?: string;
};
export type List = {
  type: "list";
  ordered: boolean;
  start: number;
  items: Block[][];
};
export type Quote = { type: "quote"; blocks: Block[] };
export type Cell = {
  blocks: Block[];
  header: boolean;
  colspan: number;
  rowspan: number;
};
export type Table = { type: "table"; rows: Cell[][] };
/** A rule or a scene break inside a scene. */
export type Break = { type: "break" };
export type Image = {
  type: "image";
  src: string;
  /** Empty for decoration. Absent while nobody has described the picture. */
  alt?: string;
  /** The picture's own size in pixels. */
  width?: number;
  height?: number;
  /** Width on the page as a percentage of the text. Absent means 100. */
  percent?: number;
  /** Absent means centred. Text never flows around a picture. */
  align?: "left" | "center" | "right";
  caption?: Inline[];
};
export type Code = { type: "code"; text: string };
export type Block =
  Paragraph | Heading | List | Quote | Table | Break | Image | Code;

export const isRun = (part: Inline): part is Run => "text" in part;
export const isNote = (part: Inline): part is Note => "note" in part;
/** The media id of a picture, or undefined for one from anywhere else. */
export const pictureId = (src: string) =>
  /^\/api\/media\/([A-Za-z0-9-]{8,64})$/.exec(src)?.[1];
/** Media ids of the pictures in clean HTML, each as often as it is shown. */
export const pictureIds = (html: string) =>
  html.includes("/api/media/")
    ? Array.from(
        html.matchAll(/\ssrc="\/api\/media\/([A-Za-z0-9-]{8,64})"/g),
        ([, id]) => id,
      )
    : [];

/**
 * Text that any XML format accepts: no control characters, no half of a
 * surrogate pair, no U+FFFE or U+FFFF.
 */
export const cleanText = (text: string) =>
  text
    .replace(/[\u2028\u2029]/g, "\n")
    .replace(
      /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x84\x86-\x9f\ufffe\uffff]|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g,
      "",
    );

/** Escape cleaned text for XML and XHTML, in elements and attributes. */
export const escapeXml = (text: string) =>
  cleanText(text)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

type Attributes = ReturnType<typeof tagAttributes>;
const none: Attributes = new Map();
export const safeLink = (url = "") => {
  const clean = url.trim();
  return /^(?:https?:\/\/|mailto:)[^\s<>"]+$/i.test(clean) ? clean : undefined;
};
/** A language tag, or undefined for anything that is not one. */
export const languageTag = (tag?: string) =>
  tag && /^[a-z]{2,3}(?:-[a-z0-9]{2,8}){0,3}$/i.test(tag) ? tag : undefined;

const marksOf: Record<string, Style> = {
  strong: { bold: true },
  b: { bold: true },
  em: { italic: true },
  i: { italic: true },
  cite: { italic: true },
  u: { underline: true },
  s: { strike: true },
  strike: { strike: true },
  del: { strike: true },
  sub: { sub: true },
  sup: { sup: true },
  mark: { highlight: true },
  code: { code: true },
  kbd: { code: true },
  tt: { code: true },
  a: {},
  span: {},
  font: {},
  ins: {},
};
// Content nobody reads as manuscript text.
const skipped = new Set([
  "template",
  "iframe",
  "object",
  "svg",
  "math",
  "select",
  "textarea",
  "button",
  "noscript",
  "audio",
  "video",
  "canvas",
  "title",
  "head",
]);
const voids = new Set([
  "br",
  "hr",
  "img",
  "col",
  "input",
  "wbr",
  "meta",
  "link",
]);
// Deeper nesting than any manuscript has is flattened, so that writers can
// use plain recursion on hostile input.
const deepest = 12;

/** Whether a tag is hidden, or holds text that was struck out while tracking. */
const hidden = (name: string, attrs: Attributes) =>
  skipped.has(name) ||
  attrs.has("hidden") ||
  /(?:display\s*:\s*none|visibility\s*:\s*hidden)/i.test(
    attrs.get("style") ?? "",
  ) ||
  // Struck-through text has no attributes. Tracked deletions name who and when.
  (name === "del" && attrs.size > 0);
function spanStyle(attrs: Attributes): Style {
  const css = attrs.get("style"),
    style: Style = {};
  if (css) {
    if (/font-weight\s*:\s*(?:bold|[6-9]00)/i.test(css)) style.bold = true;
    if (/font-style\s*:\s*italic/i.test(css)) style.italic = true;
    if (/text-decoration[^;]*underline/i.test(css)) style.underline = true;
    if (/text-decoration[^;]*line-through/i.test(css)) style.strike = true;
  }
  const lang = languageTag(attrs.get("lang"));
  if (lang) style.lang = lang;
  return style;
}
const alignment = (attrs: Attributes) =>
  (
    /text-align\s*:\s*(left|center|right|justify)/i.exec(
      attrs.get("style") ?? "",
    )?.[1] ??
    /^(left|center|right|justify)$/i.exec(attrs.get("align") ?? "")?.[1]
  )?.toLowerCase() as Align | undefined;

/** What a figure says about its picture. */
function figureStyle(attrs: Attributes): Pick<Image, "percent" | "align"> {
  const width = attrs.get("data-width") ?? "",
    align = attrs.get("data-align");
  return {
    ...(/^[1-9]\d$/.test(width) ? { percent: Number(width) } : {}),
    ...(align === "left" || align === "right" ? { align } : {}),
  };
}
/** The size of a picture in pixels, if the tag has a sensible one. */
function pixels(attrs: Attributes): Pick<Image, "width" | "height"> {
  const [width, height] = ["width", "height"].map((key) => {
    const value = attrs.get(key) ?? "";
    return /^[1-9]\d{0,5}$/.test(value) ? Number(value) : 0;
  });
  return width && height ? { width, height } : {};
}

const styleKeys = [
  "link",
  "lang",
  "highlight",
  "bold",
  "italic",
  "underline",
  "strike",
  "sub",
  "sup",
  "code",
] as const;
export const sameStyle = (a: Style, b: Style) =>
  styleKeys.every((key) => a[key] === b[key]);

/** Adds text to a line, joining it to the last run when the style matches. */
export function addText(inline: Inline[], text: string, style: Style = {}) {
  if (!text) return;
  const last = inline.at(-1);
  if (last && isRun(last) && sameStyle(last, style)) last.text += text;
  else inline.push({ ...style, text });
}

/** Appends a list of any length. Spreading a huge one overflows the stack. */
export function append<T>(target: T[], items: readonly T[]) {
  for (const item of items) target.push(item);
}

/** Three marks on a line of their own, however they were typed. */
const divider =
  /^(?:(?:\*\s*){3,}|(?:#\s*){3}|#|⁂|(?:~\s*){3,}|(?:[-–—_]\s*){3,}|(?:•\s*){3,})$/;
export const isDivider = (text: string) => {
  const value = text.trim();
  return value.length > 0 && value.length < 60 && divider.test(value);
};

type Options = {
  /** Keep empty paragraphs and repeated line breaks, as screenplays need. */
  exact?: boolean;
};
type Frame = {
  tag: string;
  blocks: Block[];
  list?: List;
  table?: Table;
  /** A caption, which goes to this picture. */
  picture?: Image;
};

/** Editor HTML as blocks. Input can be hostile; unknown markup is ignored. */
export function fromHtml(html: string, { exact }: Options = {}): Block[] {
  const root: Block[] = [];
  const frames: Frame[] = [{ tag: "", blocks: root }];
  const marks: { tag: string; style: Style }[] = [];
  let current: Style = {};
  let open: Paragraph | Heading | undefined;
  let code: { text: string } | undefined;
  let skip = "",
    depth = 0;
  // The figure that is open, and its picture once that came.
  let figure:
    { style: ReturnType<typeof figureStyle>; image?: Image } | undefined;
  // The note that is open. Marks around it don't change its text.
  let note: { inline: Inline[]; outside: typeof marks } | undefined;
  const scan = noteScan();

  const top = () => frames.at(-1)!;
  const restyle = () => {
    current = Object.assign({}, ...marks.map((m) => m.style));
  };
  /** Drops the space and the breaks that end a finished paragraph. */
  function trimmed(inline: Inline[]) {
    const out = [...inline];
    while (out.length) {
      const last = out.at(-1)!;
      if (isRun(last) && last.text !== " ") {
        // Spaces were collapsed while reading, so there is one at most.
        if (last.text.endsWith(" "))
          out[out.length - 1] = { ...last, text: last.text.slice(0, -1) };
        break;
      }
      if (isNote(last)) break;
      out.pop();
    }
    return out;
  }
  function startNote(id: string) {
    const frame = top();
    // Between the items of a list there is no line to stand in.
    if (!open && !frame.list && !frame.table)
      open = { type: "paragraph", inline: [] };
    note = { inline: [], outside: marks.splice(0) };
    open?.inline.push({ note: note.inline, id });
    restyle();
  }
  function endNote() {
    const { inline, outside } = note!;
    note = undefined;
    const text = trimmed(inline);
    inline.length = 0;
    append(inline, text);
    marks.length = 0;
    append(marks, outside);
    restyle();
  }
  /** Gives a picture its caption. Anything longer stays below the picture. */
  function endCaption({ blocks, picture }: Frame) {
    const [first] = blocks;
    if (picture && !picture.caption && first && "inline" in first) {
      picture.caption = first.inline;
      blocks.shift();
    }
    append(top().blocks, blocks);
  }
  function close(explicit = false) {
    const block = open;
    open = undefined;
    if (!block) return;
    if (exact) {
      const last = block.inline.at(-1);
      // A paragraph that ends in one <br> shows no extra line.
      if (last && "br" in last) block.inline.pop();
      if (block.inline.length || explicit) top().blocks.push(block);
      return;
    }
    // Two breaks in a row are a new paragraph.
    let part: Inline[] = [];
    const parts = [part];
    block.inline.forEach((item, i) => {
      const next = block.inline[i + 1];
      if ("br" in item && next && "br" in next) {
        if (part.length) parts.push((part = []));
      } else if (!("br" in item) || part.length) part.push(item);
    });
    for (const inline of parts.map(trimmed)) {
      if (!inlineText(inline).trim() && !inline.some(isNote)) continue;
      if (block.type === "paragraph" && isDivider(inlineText(inline)))
        top().blocks.push({ type: "break" });
      else top().blocks.push({ ...block, inline });
    }
  }
  /** Ends blocks up to and including the nearest frame of this tag. */
  function leave(tag: string, until?: RegExp) {
    let at = frames.length - 1;
    while (at > 0 && frames[at].tag !== tag) {
      if (until?.test(frames[at].tag)) return;
      at--;
    }
    if (at < 1) return;
    close();
    while (frames.length > at) {
      const frame = frames.pop()!;
      if (frame.tag === "figcaption") endCaption(frame);
    }
  }
  function enter(tag: string, blocks: Block[], extra: Partial<Frame> = {}) {
    if (frames.length <= deepest) frames.push({ tag, blocks, ...extra });
  }
  function text(raw: string) {
    if (skip) return;
    const value = cleanText(decodeEntities(raw));
    if (code) {
      code.text += value.replace(/\r\n?/g, "\n");
      return;
    }
    let run = value.replace(/[ \t\n\r\f]+/g, " ");
    // Spaces between blocks are only formatting of the file.
    if (!open && !note) {
      if (run === " " || !run) return;
      const frame = top();
      if (frame.list || frame.table) return;
      open = { type: "paragraph", inline: [] };
    }
    const { inline } = note ?? open!;
    const last = inline.at(-1);
    if (
      run[0] === " " &&
      (!last || "br" in last || (isRun(last) && last.text.endsWith(" ")))
    )
      run = run.slice(1);
    addText(inline, run, current);
  }
  function tag(name: string, closing: boolean, source: string) {
    if (skip) {
      if (name === skip) depth += closing ? -1 : source.endsWith("/>") ? 0 : 1;
      if (depth <= 0) skip = "";
      return;
    }
    if (code && name !== "pre") {
      if (name === "br") code.text += "\n";
      return;
    }
    const attrs = closing ? none : tagAttributes(source);
    if (!closing && !voids.has(name) && hidden(name, attrs)) {
      if (blockTags.has(name)) close();
      if (!source.endsWith("/>")) {
        skip = name;
        depth = 1;
      }
      return;
    }
    scan.see(name, closing, source);
    if (scan.id && !note) return startNote(scan.id);
    if (note && !scan.id) {
      endNote();
      if (name === "span") return;
    }
    if (Object.hasOwn(marksOf, name)) {
      if (closing) {
        const last = (list: typeof marks) =>
          list.findLastIndex((mark) => mark.tag === name);
        const at = last(marks);
        if (at >= 0) marks.splice(at, 1);
        else if (note) {
          // A mark from around the note ends inside it.
          const outer = last(note.outside);
          if (outer >= 0) note.outside.splice(outer, 1);
        }
      } else if (marks.length < 60) {
        const style = { ...marksOf[name] };
        if (name === "span" || name === "font" || name === "ins")
          Object.assign(style, spanStyle(attrs));
        if (name === "a") {
          const link = safeLink(attrs.get("href"));
          if (link) style.link = link;
        }
        marks.push({ tag: name, style });
      }
      restyle();
      return;
    }
    if (note) {
      if (name === "br" && note.inline.length) note.inline.push({ br: true });
      return;
    }
    if (name === "br") {
      if (!open) {
        if (!exact || top().list || top().table) return;
        open = { type: "paragraph", inline: [] };
      }
      open.inline.push({ br: true });
      return;
    }
    if (name === "img") {
      if (closing) return;
      const alt = attrs.get("alt");
      close();
      if (top().list || top().table) return;
      const image: Image = {
        type: "image",
        src: attrs.get("src") ?? "",
        ...(alt === undefined ? {} : { alt: cleanText(alt) }),
        ...pixels(attrs),
        ...figure?.style,
      };
      top().blocks.push(image);
      if (figure) figure.image = image;
      return;
    }
    const heading = /^h([1-6])$/.exec(name);
    if (name === "p" || heading) {
      if (closing) {
        close(true);
        return;
      }
      close();
      const align = alignment(attrs),
        lang = languageTag(attrs.get("lang"));
      if (top().list || top().table) return;
      open = {
        ...(heading
          ? { type: "heading" as const, level: Number(heading[1]) }
          : { type: "paragraph" as const }),
        inline: [],
        ...(align ? { align } : {}),
        ...(lang ? { lang } : {}),
      };
      return;
    }
    if (!blockTags.has(name)) return;
    if (name === "figure") {
      if (closing) leave("figcaption", /^t[dh]$/);
      close();
      figure = closing ? undefined : { style: figureStyle(attrs) };
      return;
    }
    if (name === "figcaption") {
      if (closing) leave(name);
      close();
      const picture = closing ? undefined : figure?.image;
      if (picture) enter(name, [], { picture });
      return;
    }
    if (name === "pre") {
      close();
      if (closing) {
        if (code) {
          const value = trimLines(code.text);
          if (value && !top().list && !top().table)
            top().blocks.push({ type: "code", text: value });
          code = undefined;
        }
      } else code = { text: "" };
      return;
    }
    if (name === "hr") {
      close();
      if (!top().list && !top().table) top().blocks.push({ type: "break" });
      return;
    }
    if (name === "ul" || name === "ol") {
      close();
      if (closing) return leave(name);
      if (top().list || top().table) return;
      const start = Number(attrs.get("start") ?? 1);
      const list: List = {
        type: "list",
        ordered: name === "ol",
        start: Number.isSafeInteger(start) && start >= 0 ? start : 1,
        items: [],
      };
      if (frames.length <= deepest) {
        top().blocks.push(list);
        enter(name, [], { list });
      }
      return;
    }
    if (name === "li") {
      if (closing) return leave("li", /^[uo]l$/);
      while (frames.length > 1 && top().tag === "li") leave("li");
      close();
      const list = top().list;
      if (!list) return;
      const blocks: Block[] = [];
      list.items.push(blocks);
      frames.push({ tag: "li", blocks });
      return;
    }
    if (name === "blockquote") {
      close();
      if (closing) return leave(name);
      if (top().list || top().table || frames.length > deepest) return;
      const quote: Quote = { type: "quote", blocks: [] };
      top().blocks.push(quote);
      enter(name, quote.blocks);
      return;
    }
    if (name === "table") {
      close();
      if (closing) return leave(name);
      if (top().list || top().table || frames.length > deepest) return;
      const table: Table = { type: "table", rows: [] };
      top().blocks.push(table);
      enter(name, [], { table });
      return;
    }
    if (name === "tr") {
      if (closing) return;
      while (/^t[dh]$/.test(top().tag)) leave(top().tag);
      top().table?.rows.push([]);
      return;
    }
    if (name === "td" || name === "th") {
      if (closing) return leave(name, /^table$/);
      while (/^t[dh]$/.test(top().tag)) leave(top().tag);
      const table = top().table;
      if (!table) return;
      if (!table.rows.length) table.rows.push([]);
      const span = (key: string) =>
        Math.min(50, Math.max(1, Math.trunc(Number(attrs.get(key))) || 1));
      const cell: Cell = {
        blocks: [],
        header: name === "th",
        colspan: span("colspan"),
        rowspan: span("rowspan"),
      };
      table.rows.at(-1)!.push(cell);
      frames.push({ tag: name, blocks: cell.blocks });
      return;
    }
    close();
  }
  scanHtml(html, text, tag);
  if (note) endNote();
  leave("figcaption");
  close();
  return exact ? root : tidy(root);
}

/** Drops empty lines at both ends without looking at any line twice. */
function trimLines(text: string) {
  let from = 0,
    to = text.length;
  while (text[from] === "\n") from++;
  while (to > from && text[to - 1] === "\n") to--;
  return text.slice(from, to);
}
/** Removes containers that ended up empty and repeated breaks. */
function tidy(blocks: Block[]): Block[] {
  const out: Block[] = [];
  for (const block of blocks) {
    if (block.type === "list") {
      const items = block.items.map(tidy).filter((item) => item.length);
      if (items.length) out.push({ ...block, items });
    } else if (block.type === "quote") {
      const inner = tidy(block.blocks);
      if (inner.length) out.push({ ...block, blocks: inner });
    } else if (block.type === "table") {
      const rows = block.rows
        .filter((row) => row.length)
        .map((row) =>
          row.map((cell) => ({ ...cell, blocks: tidy(cell.blocks) })),
        );
      if (rows.some((row) => row.some((cell) => cell.blocks.length)))
        out.push({ ...block, rows });
    } else if (block.type !== "break" || out.at(-1)?.type !== "break")
      out.push(block);
  }
  return out;
}

/** The words of a line, without its notes. Breaks become the given text. */
export function inlineText(inline: Inline[], gap = "\n") {
  let text = "";
  for (const part of inline) {
    if (isRun(part)) text += part.text;
    else if ("br" in part) text += gap;
  }
  return text;
}
/** All words of some blocks, one line for each paragraph. */
export function blocksText(blocks: Block[]): string {
  return blocks
    .map((block) => {
      switch (block.type) {
        case "paragraph":
        case "heading":
          return inlineText(block.inline);
        case "list":
          return block.items.map(blocksText).join("\n");
        case "quote":
          return blocksText(block.blocks);
        case "table":
          return block.rows
            .map((row) => row.map((c) => blocksText(c.blocks)).join("\t"))
            .join("\n");
        case "code":
          return block.text;
        case "image":
          return inlineText(block.caption ?? []);
        default:
          return "";
      }
    })
    .join("\n");
}

/** Splits a paragraph at its line breaks. */
export function inlineLines(inline: Inline[]): Inline[][] {
  const lines: Inline[][] = [[]];
  for (const part of inline)
    if ("br" in part) lines.push([]);
    else lines.at(-1)!.push(part);
  return lines;
}

export type Mark = (typeof styleKeys)[number];
/**
 * Writes runs with properly nested marks. `on` and `off` return the opening
 * and closing text of a mark, `text` writes the words themselves.
 */
export function nested(
  inline: Inline[],
  write: {
    on: (mark: Mark, run: Run) => string;
    off: (mark: Mark, run: Run) => string;
    text: (run: Run) => string;
    br: string;
    note?: (note: Note) => string;
  },
) {
  let out = "";
  const open: { mark: Mark; run: Run }[] = [];
  const shut = (to: number) => {
    while (open.length > to) {
      const { mark, run } = open.pop()!;
      out += write.off(mark, run);
    }
  };
  for (const part of inline) {
    if (!isRun(part)) {
      if (!isNote(part)) out += write.br;
      else if (write.note) {
        // Its number is no part of a link or a word in italics.
        shut(0);
        out += write.note(part);
      }
      continue;
    }
    const wanted = styleKeys.filter((key) => part[key]);
    let same = 0;
    while (
      same < open.length &&
      same < wanted.length &&
      open[same].mark === wanted[same] &&
      open[same].run[wanted[same]] === part[wanted[same]]
    )
      same++;
    shut(same);
    for (const mark of wanted.slice(same)) {
      out += write.on(mark, part);
      open.push({ mark, run: part });
    }
    out += write.text(part);
  }
  shut(0);
  return out;
}

const htmlTags: Partial<Record<Mark, string>> = {
  highlight: "mark",
  bold: "strong",
  italic: "em",
  underline: "u",
  strike: "s",
  sub: "sub",
  sup: "sup",
  code: "code",
};
/** Inline content as XHTML, which is also valid editor HTML. */
export const inlineHtml = (
  inline: Inline[],
  note?: (note: Note) => string,
): string =>
  nested(inline, {
    on: (mark, style) =>
      mark === "link"
        ? '<a href="' + escapeXml(style.link!) + '">'
        : mark === "lang"
          ? `<span lang="${escapeXml(style.lang!)}" xml:lang="${escapeXml(style.lang!)}">`
          : "<" + htmlTags[mark] + ">",
    off: (mark) =>
      mark === "link"
        ? "</a>"
        : mark === "lang"
          ? "</span>"
          : "</" + htmlTags[mark] + ">",
    text: (run) => escapeXml(run.text),
    br: "<br/>",
    note,
  });

/** Blocks as the HTML the scene editor stores. */
export function toHtml(blocks: Block[]): string {
  const attrs = (b: Paragraph | Heading) =>
    b.align && b.align !== "left" ? ` style="text-align: ${b.align}"` : "";
  return blocks
    .map((b) => {
      switch (b.type) {
        case "paragraph":
          return `<p${attrs(b)}>${editorInline(b.inline)}</p>`;
        case "heading": {
          const tag = "h" + Math.min(3, b.level);
          return `<${tag}${attrs(b)}>${editorInline(b.inline)}</${tag}>`;
        }
        case "list": {
          const tag = b.ordered ? "ol" : "ul";
          return (
            `<${tag}${b.ordered && b.start !== 1 ? ` start="${b.start}"` : ""}>` +
            b.items.map((item) => "<li>" + toHtml(item) + "</li>").join("") +
            `</${tag}>`
          );
        }
        case "quote":
          return "<blockquote>" + toHtml(b.blocks) + "</blockquote>";
        case "table":
          return (
            "<table><tbody>" +
            b.rows
              .map(
                (row) =>
                  "<tr>" +
                  row
                    .map((c) => {
                      const tag = c.header ? "th" : "td";
                      return (
                        `<${tag} colspan="${c.colspan}" rowspan="${c.rowspan}">` +
                        (toHtml(c.blocks) || "<p></p>") +
                        `</${tag}>`
                      );
                    })
                    .join("") +
                  "</tr>",
              )
              .join("") +
            "</tbody></table>"
          );
        case "code":
          return "<pre><code>" + escapeXml(b.text) + "</code></pre>";
        case "break":
          return "<hr>";
        case "image":
          return figure(b);
      }
    })
    .join("");
}
/** A picture as the editor stores it. One from anywhere else can't be kept. */
function figure({ src, alt, percent, align, caption, ...size }: Image) {
  const words = caption?.length ? editorInline(caption) : "";
  if (!pictureId(src)) return words && `<p>${words}</p>`;
  return (
    "<figure" +
    (percent && percent < 100 ? ` data-width="${percent}"` : "") +
    (align && align !== "center" ? ` data-align="${align}"` : "") +
    `><img src="${src}"` +
    (alt === undefined ? "" : ` alt="${escapeXml(alt)}"`) +
    (size.width && size.height
      ? ` width="${size.width}" height="${size.height}"`
      : "") +
    ">" +
    (words && `<figcaption>${words}</figcaption>`) +
    "</figure>"
  );
}
const editorInline = (inline: Inline[]): string =>
  inlineHtml(
    inline,
    ({ note, id }) =>
      `<span data-footnote="${escapeXml(id)}">${editorInline(note)}</span>`,
  )
    .replaceAll("<br/>", "<br>")
    .replace(/ xml:lang="[^"]*"/g, "");
