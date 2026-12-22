import {
  blank,
  id,
  newAct,
  newChapter,
  newScene,
  type Project,
} from "./model.ts";
import { append, cleanText, inlineLines, inlineText, toHtml } from "./doc.ts";
import {
  capitals,
  emphasis,
  emphasize,
  scriptBlocks,
  scriptElements,
  speakerName,
  type Element,
} from "./script.ts";
import { forgetNames } from "./imports.ts";
import { actName, chapterName, sceneElements, sceneName } from "./scenes.ts";

// Fountain 1.1, https://fountain.io/syntax

const known =
  /^(?:title|credit|authors?|source|draft date|date|contact|contact info|copyright|notes|revision)$/i;
const field = /^([A-Za-z][A-Za-z ]{0,30}):(.*)$/;
const keyOf = (line = "") => field.exec(line)?.[1].trim().toLowerCase() ?? "";
/** Title page keys and their lines, and the number of lines they take. */
function titlePage(lines: string[]) {
  const fields = new Map<string, string[]>();
  let at = 0,
    values: string[] | undefined;
  while (at < lines.length && !lines[at].trim()) at++;
  // Any key can come first, but one of the usual ones has to be there.
  if (!keyOf(lines[at])) return { fields, rest: 0 };
  for (let i = at; !known.test(keyOf(lines[i])); i++)
    if (!lines[i]?.trim()) return { fields, rest: 0 };
  let after = at;
  for (; at < lines.length; at++) {
    const line = lines[at];
    if (!line.trim()) {
      // A title page ends at an empty line, unless a known key follows.
      let next = at + 1;
      while (next < lines.length && !lines[next].trim()) next++;
      if (!known.test(keyOf(lines[next]))) break;
      at = next - 1;
      continue;
    }
    if (values && /^(?:\t| {2,})/.test(line)) values.push(line.trim());
    else {
      const key = keyOf(line);
      if (!key) break;
      const value = line.slice(line.indexOf(":") + 1).trim();
      values = fields.get(key) ?? [];
      if (value) values.push(value);
      fields.set(key, values);
    }
    after = at + 1;
  }
  return { fields, rest: after };
}

/** Whether a mark at this place was escaped with a backslash. */
function escaped(text: string, at: number) {
  let n = 0;
  while (text[at - 1 - n] === "\\") n++;
  return n % 2 === 1;
}
/**
 * Replaces everything between two marks. Where `stop` finds a match after an
 * opening mark and before the closing one, the marks are only text.
 */
function takeOut(
  text: string,
  [open, close]: [string, string],
  found: (inner: string) => string,
  stop?: RegExp,
) {
  let out = "",
    from = 0,
    at = 0,
    barrier = -1;
  for (;;) {
    const start = text.indexOf(open, at);
    if (start < 0) break;
    if (escaped(text, start)) {
      at = start + 1;
      continue;
    }
    if (stop && barrier < start) {
      stop.lastIndex = start;
      barrier = stop.exec(text)?.index ?? text.length;
    }
    const end = text.indexOf(close, start + open.length);
    if (end < 0) break;
    if (stop && end > barrier) {
      at = barrier;
      continue;
    }
    out +=
      text.slice(from, start) + found(text.slice(start + open.length, end));
    from = at = end + close.length;
  }
  return out + text.slice(from);
}
// Stand for what was taken out. cleanText() removes them from the source.
const noteMark = "\u0091",
  gapMark = "\u0092";
/** A line without marks and without the double space one leaves behind. */
function unmarked(line: string, mark: string) {
  let space = false;
  const pieces = line.split(mark).map((piece) => {
    const rest = space && piece[0] === " " ? piece.slice(1) : piece;
    if (rest) space = rest.endsWith(" ");
    return rest;
  });
  return pieces.join("");
}

export type Fountain = {
  title: Map<string, string[]>;
  elements: Element[];
  /** Text the writer switched off. */
  boneyard: string[];
};
export function parseFountain(raw: string): Fountain {
  const boneyard: string[] = [];
  const text = takeOut(
    cleanText(raw.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n")),
    ["/*", "*/"],
    (inner) => {
      if (inner.trim()) boneyard.push(inner.trim());
      return gapMark;
    },
  );
  // A line that held only switched off text is not an empty line.
  const lines: string[] = [];
  for (const line of text.split("\n")) {
    const rest = line.includes(gapMark) ? unmarked(line, gapMark) : line;
    if (rest === line || rest.trim()) lines.push(rest);
  }
  const { fields, rest } = titlePage(lines);
  const notes: string[] = [];
  const body = takeOut(
    lines.slice(rest).join("\n"),
    ["[[", "]]"],
    (inner) => {
      notes.push(inner.trim());
      return noteMark;
    },
    /\n[ \t]?\n/g,
  );
  if (!notes.length)
    return { title: fields, elements: scriptElements(body), boneyard };
  // Each note follows the paragraph it stands in, so none breaks up a speech.
  const elements: Element[] = [];
  let plain: string[] = [],
    next = 0,
    said = 0;
  const flush = () => {
    append(elements, scriptElements(plain));
    plain = [];
    for (; said < next; said++)
      if (notes[said])
        elements.push({ kind: "note", inline: [{ text: notes[said] }] });
  };
  for (const line of body.split("\n")) {
    if (line.includes(noteMark)) {
      for (const c of line) if (c === noteMark) next++;
      const words = unmarked(line, noteMark);
      if (words.trim()) plain.push(words.trimEnd());
      continue;
    }
    if (!line.trim() && said < next) flush();
    plain.push(line);
  }
  flush();
  return { title: fields, elements, boneyard };
}

const longest = 16_000_000;
/** Title page keys that have a field in the project. */
const used = new Set(
  "title author authors credit source draft date contact copyright"
    .split(" ")
    .concat("draft date", "contact info"),
);
export function fromFountain(raw: string): Project {
  if (raw.length > longest)
    throw Error("Screenplay exceeds 16 million characters.");
  const { title, elements, boneyard } = parseFountain(raw);
  const p = blank();
  const value = (...keys: string[]) => {
    const lines = keys.flatMap((key) => title.get(key) ?? []);
    return lines.map((line) => inlineText(emphasis(line)).trim());
  };
  p.title = value("title").join(" ") || p.title;
  p.author = value("author", "authors").join(", ");
  const details = {
    credit: value("credit").join(" "),
    source: value("source").join("\n"),
    draft: value("draft date", "date").join(" "),
    contact: value("contact", "contact info").join("\n"),
    copyright: value("copyright").join("\n"),
  };
  const given = Object.entries(details).filter(([, text]) => text);
  if (given.length) p.publishing = Object.fromEntries(given);
  const today = new Date().toISOString().slice(0, 10);
  const keep = (title: string, body: string) =>
    p.snippets.push({ id: id(), title, body, pinned: false, date: today });
  // The project has no place for these, but they are the writer's words.
  const others = [...title.keys()].filter((key) => !used.has(key));
  if (others.length)
    keep(
      "Fountain title page",
      others.map((key) => key + ": " + value(key).join("\n")).join("\n"),
    );

  let act = p.acts[0],
    chapter = act.chapters[0],
    scene = chapter.scenes[0],
    lines: Element[] = [],
    // What the current act, chapter and scene already hold.
    actUsed = false,
    chapterUsed = false,
    sceneUsed = false,
    named = false;
  function flush() {
    if (lines.length) {
      scene.body = toHtml(scriptBlocks(lines));
      scene.html = true;
      lines = [];
    }
  }
  function next() {
    flush();
    if (sceneUsed) {
      scene = newScene();
      chapter.scenes.push(scene);
    }
    sceneUsed = true;
  }
  for (const element of elements) {
    const { kind, inline } = element;
    const text = () => inlineText(inline, " ").trim();
    if (kind === "section" && element.level! < 3) {
      flush();
      if (element.level === 1) {
        if (actUsed || chapterUsed || sceneUsed) {
          act = newAct();
          p.acts.push(act);
        }
        act.title = text();
        actUsed = true;
        chapterUsed = false;
        chapter = act.chapters[0];
      } else {
        if (chapterUsed || sceneUsed) {
          chapter = newChapter();
          act.chapters.push(chapter);
        }
        chapter.title = text();
        chapterUsed = true;
      }
      scene = chapter.scenes[0];
      sceneUsed = named = false;
    } else if (kind === "section") {
      next();
      scene.title = text();
      named = true;
    } else if (kind === "heading" && !(named && !lines.length)) {
      next();
      scene.title = text();
      named = false;
    } else if (kind === "synopsis") {
      scene.summary += (scene.summary ? "\n" : "") + text();
    } else if (kind === "note") {
      (scene.comments ??= []).push({
        id: id(),
        quote: "",
        body: inlineText(inline),
        author: "Fountain note",
        from: 0,
        resolved: false,
      });
    } else {
      lines.push(element);
      sceneUsed = true;
      named = false;
    }
  }
  flush();
  for (const body of boneyard) keep("Fountain boneyard", body);
  return forgetNames(p);
}

const one = (text: string) => cleanText(text).replace(/\s+/g, " ").trim();
/** What our own parser makes of the first line of a paragraph. */
const ours = (text: string, below: boolean) =>
  scriptElements(below ? [text] : [text, "x"])[0]?.kind;
/**
 * What any program that follows the specification makes of a first line. Ours
 * reads a little more, so a line is forced when either would misread it.
 */
function read(text: string, below: boolean) {
  if (/^(?:INT\.?\/EXT|EXT\.?\/INT|INT|EXT|I\/E|EST)[. ]/i.test(text))
    return "heading";
  if (below && text.endsWith("TO:") && capitals(text)) return "transition";
  if (!below && capitals(speakerName(text))) return "character";
  return ours(text, below);
}
const heading = (text: string) =>
  (text[0] === "." ? ". " : read(text, true) === "heading" ? "" : ".") + text;

type Setting = {
  /** The lines belong to the speech of a character. */
  speech?: boolean;
  /** A speech follows. */
  spoken?: boolean;
};
function writeElement(e: Element, { speech, spoken }: Setting = {}) {
  const lines = inlineLines(e.inline).map(emphasize),
    rows = lines.map((line) => line.trim());
  const text = rows.filter(Boolean).join(" ");
  switch (e.kind) {
    case "page":
      return "===";
    case "heading":
      return heading(text);
    case "character":
      return (
        (spoken && ours(text, false) === "character" ? "" : "@") +
        text +
        (e.dual ? " ^" : "")
      );
    case "lyric":
      return rows.map((row) => "~" + row).join("\n");
    case "centered":
      return rows
        .filter(Boolean)
        .map((row) => "> " + row + " <")
        .join("\n");
    case "transition":
      return /TO:$|^FADE IN:$/.test(text) && read(text, true) === "transition"
        ? text
        : "> " + text;
    case "synopsis":
      return "= " + text;
    case "section":
      // Another section here would divide the scene.
      return "!" + "#".repeat(e.level ?? 3) + " " + text;
    case "aside":
    case "dialogue":
      if (speech)
        return rows
          .map((row) =>
            !row ? "  " : /^(?:~|={3,}$)/.test(row) ? "\\" + row : row,
          )
          .join("\n");
  }
  return rows
    .map((row, i) => {
      if (!row) return "";
      const space = /^\s*/.exec(lines[i])![0].replaceAll("\u00a0", " "),
        first = !rows[i - 1],
        marked = /^(?:[!>~]|={3,}$)/.test(row);
      return (
        (marked || (first && read(row, !rows[i + 1]) !== "action") ? "!" : "") +
        space +
        row
      );
    })
    .join("\n");
}

type Options = {
  /** Write comments as notes. */
  comments?: boolean;
};
export function fountain(p: Project, { comments }: Options = {}) {
  const out: string[] = [];
  const say = (key: string, text = "") => {
    const lines = cleanText(text)
      .split("\n")
      .map((line) => emphasize([{ text: line.trim() }]))
      .filter(Boolean);
    if (lines.length === 1) out.push(key + ": " + lines[0]);
    else if (lines.length)
      out.push(key + ":", ...lines.map((line) => "    " + line));
  };
  const details = p.publishing ?? {};
  say("Title", one(p.title) || "Untitled");
  say("Credit", details.credit);
  say("Author", one(p.author));
  say("Source", details.source);
  say("Draft date", details.draft);
  say("Contact", details.contact);
  say("Copyright", details.copyright);
  out.push("");
  let n = 0;
  for (const [i, a] of p.acts.entries()) {
    if (p.acts.length > 1 || a.title.trim())
      out.push("# " + emphasize([{ text: one(actName(a, i)) }]), "");
    for (const c of a.chapters) {
      n++;
      if (a.chapters.length > 1 || c.title.trim())
        out.push("## " + emphasize([{ text: one(chapterName(c, n)) }]), "");
      // A heading inside a scene starts another one, which counts as well.
      let k = 0;
      for (const s of c.scenes) {
        let elements = sceneElements(s);
        const own = elements[0],
          opens = own?.kind === "heading",
          title = one(s.title);
        const name = () => emphasize([{ text: title }]);
        if (opens && (!title || title === one(inlineText(own.inline)))) {
          out.push(writeElement(own), "");
          elements = elements.slice(1);
        } else if (opens)
          // The scene has its own heading, so its title names a section.
          out.push("### " + name(), "");
        else if (title) out.push(heading(name()), "");
        else if (k || !own || own.kind === "synopsis")
          out.push("." + sceneName(s, k), "");
        const summary = cleanText(s.summary).trim();
        if (summary) {
          for (const v of summary.split("\n"))
            out.push(("= " + emphasize([{ text: v.trim() }])).trimEnd());
          out.push("");
        }
        if (comments)
          for (const note of s.comments ?? [])
            out.push(
              "[[" +
                one(
                  (note.author ? note.author + ": " : "") + note.body,
                ).replaceAll("]]", "] ]") +
                "]]",
              "",
            );
        k++;
        let speech = false;
        for (const [at, e] of elements.entries()) {
          const spoken = isSpoken(elements[at + 1]);
          speech = e.kind === "character" || (speech && isSpoken(e));
          if (e.kind === "heading" && e !== own) k++;
          out.push(writeElement(e, { speech, spoken }));
          // The lines of a speech stay together.
          if (!speech || !spoken) out.push("");
        }
      }
    }
  }
  return out.join("\n").trimEnd() + "\n";
}
const isSpoken = (e?: Element) =>
  e?.kind === "dialogue" ||
  e?.kind === "aside" ||
  (e?.kind === "lyric" && !e.alone);
