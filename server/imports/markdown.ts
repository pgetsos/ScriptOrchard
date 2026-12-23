import { parse } from "yaml";
import {
  append,
  inlineText,
  isDivider,
  languageTag,
  type Block,
  type Image,
} from "../../shared/doc.ts";
import { fromMarkdown } from "../../shared/fromMarkdown.ts";
import {
  forgetNames,
  tally,
  type HeadingChoice,
  type Left,
  type Moved,
  type Reading,
} from "../../shared/imports.ts";
import { markFor, placeMarks } from "../../shared/marks.ts";
import { blank, id, type Project, type Scene } from "../../shared/model.ts";
import {
  footnotes,
  isHeading,
  rolesOf,
  sortBook,
  type Part,
  type Setting,
} from "./book.ts";
import { album, mapPictures } from "./pictures.ts";

// Reads a manuscript in Markdown. It is cut at its headings and breaks first,
// one line at a time, so that no pattern ever runs over all of it.

type Comment = NonNullable<Scene["comments"]>[number];
/** What one or more files hold beside their text. */
export function findings() {
  const left = tally<Left>();
  return {
    left,
    moved: tally<Moved>(),
    pictures: album(left),
    notes: footnotes(left),
    comments: new Map<string, Comment>(),
    /** Counts notes and comments, so that each has a key of its own. */
    keys: 0,
  };
}
export type Findings = ReturnType<typeof findings>;
/** The bytes of a picture that stands beside the document, by its address. */
export type Beside = (address: string) => Buffer | undefined;

// Emphasis ends at a sign of punctuation, but not before a letter, and a mark
// counts as one. So brackets go around it until Markdown has been read.
const bracketed = (key: string) => "\\[" + markFor(key) + "\\]";
const unbracket = (text: string) =>
  text.replace(/\\?\[(\ufdd0[a-z\d]{1,20}\ufdd0)\\?\]/g, "$1");

function comment(found: Findings, text: string) {
  const body = text.trim();
  if (!body) return "";
  const key = "comment" + ++found.keys;
  found.comments.set(key, {
    id: id(),
    quote: "",
    body,
    author: "Markdown comment",
    from: 0,
    resolved: false,
  });
  return bracketed(key);
}
function note(found: Findings, text: string) {
  const key = "note" + ++found.keys;
  found.notes.set(
    key,
    mapPictures(fromMarkdown(text), ({ src, alt }) => {
      found.left.add("picture", 1, alt || src);
      return undefined;
    }),
  );
  return bracketed(key);
}

export type Data = { title: string; author: string; language: string };
/** The lines between two "---" at the start of a file, if they are data. */
function frontMatter(lines: string[], found: Findings) {
  const data: Data = { title: "", author: "", language: "" };
  const none = { from: 0, data };
  if (!/^---\s*$/.test(lines[0] ?? "")) return none;
  let end = 1;
  // A break between two paragraphs looks the same, but what follows does not.
  while (end < lines.length && !/^(?:---|\.\.\.)\s*$/.test(lines[end]))
    if (
      end > 500 ||
      !/^(?:[\p{L}\d][^:]{0,60}:(?:\s|$)|\s|-\s|#|$)/u.test(lines[end++])
    )
      return none;
  if (end === lines.length || end === 1) return none;
  let values: unknown;
  try {
    values = parse(lines.slice(1, end).join("\n"), {
      schema: "failsafe",
      maxAliasCount: 0,
    });
  } catch {
    return none;
  }
  if (!values || typeof values !== "object") return none;
  for (const [key, value] of Object.entries(values)) {
    const words = (Array.isArray(value) ? value : [value])
      .filter((x) => typeof x === "string")
      .join(", ")
      .trim();
    const name = key.toLowerCase();
    if (name === "title") data.title = words;
    else if (/^authors?$/.test(name)) data.author = words;
    else if (/^lang(?:uage)?$/.test(name) && languageTag(words))
      data.language = languageTag(words)!;
    else if (words || typeof value !== "string")
      found.left.add("field", 1, key);
  }
  return { from: end + 1, data };
}

const fenceSign = /^ {0,3}(`{3,}|~{3,})/;
/** Tells for one line after the other whether it is part of a code block. */
function fences() {
  let open = "";
  return (line: string) => {
    const sign = fenceSign.exec(line)?.[1];
    if (!open) return !!(open = sign ?? "");
    if (sign && sign[0] === open[0] && sign.length >= open.length) open = "";
    return true;
  };
}

/** Takes "<!-- hidden text -->" out of the lines, as comments. */
function takeComments(lines: string[], found: Findings) {
  const close = lines.findLastIndex((line) => line.includes("-->"));
  const inCode = fences(),
    out: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    let rest = lines[i];
    if (inCode(rest) || !rest.includes("<!--")) {
      out.push(rest);
      continue;
    }
    const pieces: string[] = [];
    for (let at; (at = rest.indexOf("<!--")) >= 0;) {
      let end = rest.indexOf("-->", at + 4);
      if (end < 0 && i >= close) {
        // It never ends, so it is text.
        rest = rest.replaceAll("<!--", "&lt;!--");
        break;
      }
      pieces.push(rest.slice(0, at));
      rest = rest.slice(at + 4);
      const inside: string[] = [];
      while ((end = rest.indexOf("-->")) < 0) {
        inside.push(rest);
        rest = lines[++i];
      }
      inside.push(rest.slice(0, end));
      pieces.push(comment(found, inside.join("\n")));
      rest = rest.slice(end + 3);
    }
    out.push(pieces.join("") + rest);
  }
  return out;
}

const definition = /^ {0,3}\[\^([^\]\s]{1,80})\]:[ \t]*(.*)$/;
const linkTarget = /^ {0,3}\[([^\]^][^\]]{0,200})\]:[ \t]*\S/;
const indented = /^(?: {2,}|\t)/;
/** Takes the texts of footnotes out, and leaves a mark for each number. */
function takeNotes(lines: string[], found: Findings) {
  const texts = new Map<string, string>(),
    kept: string[] = [];
  let inCode = fences();
  for (let i = 0; i < lines.length; i++) {
    const start = inCode(lines[i]) ? undefined : definition.exec(lines[i]);
    if (!start || texts.has(start[1].toLowerCase())) {
      kept.push(lines[i]);
      continue;
    }
    const text = [start[2]];
    // A note goes on to the next empty line, and after it if the text there is
    // indented.
    for (; i + 1 < lines.length; i++) {
      const next = lines[i + 1];
      if (!next.trim()) {
        let after = i + 2;
        while (after < lines.length && !lines[after].trim()) after++;
        if (!indented.test(lines[after] ?? "")) break;
        text.push("");
        i = after - 2;
        continue;
      }
      if (
        definition.test(next) ||
        linkTarget.test(next) ||
        /^ {0,3}(?:#{1,6}\s|`{3}|~{3})/.test(next)
      )
        break;
      text.push(next.replace(/^(?: {1,4}|\t)/, ""));
    }
    texts.set(start[1].toLowerCase(), text.join("\n"));
    kept.push("");
  }
  const marks = new Map<string, string>();
  const numbered = (all: string, name: string) => {
    const label = name.toLowerCase(),
      text = texts.get(label);
    if (text === undefined) return all;
    const mark = marks.get(label) ?? note(found, text);
    marks.set(label, mark);
    return mark;
  };
  inCode = fences();
  const out = kept.map((line) => {
    if (inCode(line) || !line.includes("^")) return line;
    const text = texts.size
      ? line.replace(/\[\^([^\]\s]{1,80})\]/g, numbered)
      : line;
    // Notes can also stand in the text itself: "^[Like this one.]"
    return text.replace(
      /\^\[((?:[^[\]\\\ufdd0]|\\.|\[[^[\]]{0,300}\]){1,2000})\]/g,
      (_all, words: string) => note(found, words),
    );
  });
  const unused = [...texts.keys()].filter((label) => !marks.has(label));
  return {
    lines: out,
    unused: unused.map((label) => `[${label}] ${texts.get(label)}`),
  };
}

/** Lines such as "[1]: https://…", which links anywhere in the file can use. */
function takeTargets(lines: string[]) {
  const targets = new Map<string, string>(),
    inCode = fences();
  const out = lines.filter((line) => {
    const name = inCode(line) ? undefined : linkTarget.exec(line)?.[1];
    if (!name || targets.has(name.toLowerCase())) return true;
    targets.set(name.toLowerCase(), line);
    return false;
  });
  const used = new Set<string>();
  return {
    lines: out,
    /** The targets that a piece of the text names. */
    of(text: string) {
      if (!targets.size) return "";
      const names = new Set(
        [...text.matchAll(/\[([^[\]]{1,200})\]/g)].map((m) =>
          m[1].toLowerCase(),
        ),
      );
      return [...names]
        .flatMap((name) => {
          const line = targets.get(name);
          if (line) used.add(name);
          return line ? ["\n" + line] : [];
        })
        .join("");
    },
    unused: () =>
      [...targets].filter(([name]) => !used.has(name)).map(([, line]) => line),
  };
}

const heading = /^ {0,3}(#{1,6})(?:[ \t]+(.*))?$/;
/** Text that ends like a sentence is no heading, whatever stands below it. */
const isTitle = (line: string) =>
  line.length < 120 && !/[.,;:…]["”’»*_]*\s*$/.test(line);

/** A Markdown file as headings, breaks between scenes, and what is between. */
export function markdownParts(text: string, found: Findings, beside?: Beside) {
  const all = text.split("\n");
  const { from, data } = frontMatter(all, found);
  const { lines: noted, unused } = takeNotes(
    takeComments(all.slice(from), found),
    found,
  );
  const targets = takeTargets(noted),
    { lines } = targets;
  const parts: Part[] = [],
    inCode = fences();
  let piece: string[] = [];
  const read = (markdown: string) =>
    mapPictures(
      fromMarkdown(markdown + "\n" + targets.of(markdown), unbracket),
      (picture) => pictureOf(picture, found, beside),
    );
  const flush = () => {
    const markdown = piece.join("\n");
    piece = [];
    if (markdown.trim()) append<Part>(parts, read(markdown));
  };
  const title = (level: number, words: string) => {
    flush();
    const [first] = read(words.replace(/(?:^|[ \t])#+[ \t]*$/, "").trim());
    parts.push({
      type: "heading",
      level,
      inline: first && "inline" in first ? (first.inline ?? []) : [],
    });
  };
  let inList = false;
  for (const [i, line] of lines.entries()) {
    if (inCode(line)) {
      piece.push(line);
      continue;
    }
    const above = piece.at(-1) ?? "",
      alone = !above.trim();
    const mark = heading.exec(line);
    if (mark && (mark[2]?.trim() || mark[1].length > 1)) {
      title(mark[1].length, mark[2] ?? "");
      continue;
    }
    // A title can be underlined, with "===" or "---".
    const under = /^ {0,3}(=+|-+)[ \t]*$/.exec(line)?.[1];
    if (
      under &&
      !alone &&
      !piece.at(-2)?.trim() &&
      isTitle(above) &&
      !/^\s*(?:[-*+>|]|\d+[.)])/.test(above)
    ) {
      piece.pop();
      title(under[0] === "=" ? 1 : 2, above);
      continue;
    }
    if (isDivider(line)) {
      flush();
      parts.push({ type: "divider", text: line.trim() });
      continue;
    }
    if (line.trim() && !indented.test(line))
      inList = /^ {0,3}(?:[-*+]|\d+[.)])\s/.test(line);
    // An indented paragraph is code for Markdown, but not in a novel.
    piece.push(
      alone && !inList && line.length > 60 && /^\s+["'“”„«‘—–\p{L}]/u.test(line)
        ? line.trimStart()
        : i && under && !alone
          ? "\n" + line
          : line,
    );
  }
  flush();
  // Where "* * *" stands between scenes, "***" is a line inside one.
  const spaced = parts.some(
    (part) => part.type === "divider" && part.text === "* * *",
  );
  return {
    data,
    loose: [...unused, ...targets.unused()],
    parts: parts.map((part): Part =>
      spaced && part.type === "divider" && part.text === "***"
        ? { type: "break" }
        : part,
    ),
  };
}

/** A picture that is in the file, or beside it. Others are only counted. */
function pictureOf(
  { src, alt }: Image,
  { left, pictures }: Findings,
  beside?: Beside,
): Image | undefined {
  const inside = /^data:image\/[\w.+-]{1,40};base64,/.exec(src);
  const data = inside
    ? Buffer.from(src.slice(inside[0].length), "base64")
    : beside?.(src);
  if (!data) {
    left.add("picture", 1, inside ? alt : src);
    return;
  }
  const picture = pictures.add(data, alt || (inside ? "" : src));
  return picture && { ...picture, ...(alt ? { alt } : {}) };
}

/** Puts notes and comments where their marks are. */
export const finisher =
  ({ notes, comments, moved }: Findings): Setting["finish"] =>
  (blocks: Block[], scene: Scene) =>
    placeMarks(blocks, (key, from) => {
      const comment = comments.get(key);
      if (!comment) return notes.take(key);
      comments.delete(key);
      moved.add("comment");
      (scene.comments ??= []).push({ ...comment, from });
      return undefined;
    });
/** What is known once all scenes are written. */
export function complete(
  p: Project,
  found: Findings,
  loose: string[],
): Reading {
  if (loose.length) {
    found.moved.add("loose", loose.length);
    p.snippets.push({
      id: id(),
      title: "Notes without a place",
      body: loose.join("\n\n"),
      pinned: false,
      date: new Date().toISOString().slice(0, 10),
    });
  }
  const media = found.pictures.list(p);
  return {
    project: forgetNames(p),
    media,
    left: found.left.list(),
    moved: found.moved.list(),
  };
}

/** "by Nell Tide" below the title, in a few languages. */
export const byline =
  /^(?:by|von|par|por|door|di|από|του|της)\s+(\p{Lu}.{0,100})$/u;
export function readMarkdown(text: string, wanted?: HeadingChoice): Reading {
  const found = findings(),
    { parts, data, loose } = markdownParts(text, found);
  const { roles, headings } = rolesOf(parts, wanted, true);
  const p = blank();
  const second = parts[1];
  if (
    second?.type === "paragraph" &&
    isHeading(parts[0]) &&
    roles[parts[0].level] === "title"
  ) {
    const name = byline.exec(inlineText(second.inline).trim())?.[1];
    if (name) {
      p.author = name;
      parts.splice(1, 1);
    }
  }
  sortBook(p, parts, { roles, breaks: false, finish: finisher(found) });
  if (data.title) p.title = data.title;
  if (data.author) p.author = data.author;
  if (data.language) p.language = data.language;
  return {
    ...complete(p, found, loose),
    ...(headings ? { headings } : {}),
  };
}
