import {
  blank,
  id,
  newAct,
  newChapter,
  newScene,
  type Project,
} from "./model.ts";
import {
  append,
  cleanText,
  inlineLines,
  inlineText,
  toHtml,
  type Inline,
} from "./doc.ts";
import {
  emphasis,
  emphasize,
  scriptBlocks,
  scriptElements,
  speakerName,
  type Element,
} from "./script.ts";
import { actName, chapterName, sceneElements, sceneName } from "./scenes.ts";

// Fountain 1.1, https://fountain.io/syntax

const known =
  /^(?:title|credit|authors?|source|draft date|date|contact|contact info|copyright|notes|revision)$/i;
const field = /^([A-Za-z][A-Za-z ]{0,30}):(.*)$/;
/** Title page keys and their lines, and the text after them. */
function titlePage(lines: string[]) {
  const fields = new Map<string, string[]>();
  let at = 0,
    values: string[] | undefined;
  while (at < lines.length && !lines[at].trim()) at++;
  if (!known.test(field.exec(lines[at] ?? "")?.[1].trim() ?? ""))
    return { fields, rest: 0 };
  let after = at;
  for (; at < lines.length; at++) {
    const line = lines[at];
    if (!line.trim()) {
      // A title page ends at an empty line, unless a known key follows.
      let next = at + 1;
      while (next < lines.length && !lines[next].trim()) next++;
      const key = field.exec(lines[next] ?? "")?.[1].trim() ?? "";
      if (!known.test(key)) break;
      at = next - 1;
      continue;
    }
    if (values && /^(?:\t| {2,})/.test(line)) values.push(line.trim());
    else {
      const m = field.exec(line);
      if (!m) break;
      values = m[2].trim() ? [m[2].trim()] : [];
      const key = m[1].trim().toLowerCase();
      if (!fields.has(key)) fields.set(key, values);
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
/** Takes text between two marks out of a script. */
function takeOut(
  text: string,
  open: string,
  close: string,
  found: (inner: string, at: number) => string | undefined,
) {
  let out = "",
    from = 0,
    at = 0;
  for (;;) {
    const start = text.indexOf(open, at);
    if (start < 0) break;
    if (escaped(text, start)) {
      at = start + 1;
      continue;
    }
    const end = text.indexOf(close, start + open.length);
    if (end < 0) break;
    const kept = found(text.slice(start + open.length, end), start);
    if (kept === undefined) {
      at = start + open.length;
      continue;
    }
    out += text.slice(from, start) + kept;
    from = at = end + close.length;
  }
  return out + text.slice(from);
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
    "/*",
    "*/",
    (inner) => {
      if (inner.trim()) boneyard.push(inner.trim());
      return "";
    },
  );
  const lines = text.split("\n");
  const { fields, rest } = titlePage(lines);
  const notes: string[] = [];
  const mark = "\u0091";
  const body = takeOut(lines.slice(rest).join("\n"), "[[", "]]", (inner) => {
    if (/\n[ \t]?\n/.test(inner)) return;
    notes.push(inner.trim());
    return mark;
  });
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
    const parts = line.split(mark),
      words = parts.join("");
    if (parts.length > 1) {
      next += parts.length - 1;
      // A line that held only notes is not an empty line.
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
  for (const body of boneyard)
    p.snippets.push({
      id: id(),
      title: "Fountain boneyard",
      body,
      pinned: false,
      date: new Date().toISOString().slice(0, 10),
    });
  // Names the export had to invent go back to being empty titles.
  let n = 0;
  for (const [i, a] of p.acts.entries()) {
    if (a.title === actName({ title: "" }, i)) a.title = "";
    for (const c of a.chapters) {
      if (c.title === chapterName({ title: "" }, ++n)) c.title = "";
      for (const [k, s] of c.scenes.entries())
        if (s.title === sceneName({ title: "" }, k)) s.title = "";
    }
  }
  return p;
}

const one = (text: string) => cleanText(text).replace(/\s+/g, " ").trim();
const loud = (text: string) =>
  /\p{Lu}/u.test(text) && text.toUpperCase() === text;
/**
 * What any program that follows the specification makes of a first line. Ours
 * reads a little more, so a line is forced when either would misread it.
 */
function read(text: string, below: boolean) {
  if (/^(?:INT\.?\/EXT|EXT\.?\/INT|INT|EXT|I\/E|EST)[. ]/i.test(text))
    return "heading";
  if (below && text.endsWith("TO:") && loud(text)) return "transition";
  if (!below && loud(speakerName(text))) return "character";
  return scriptElements(below ? [text] : [text, "x"])[0]?.kind;
}
const heading = (text: string) =>
  (read(text, true) === "heading" ? "" : text[0] === "." ? ". " : ".") + text;

function writeElement(e: Element, spoken: boolean) {
  const rows = inlineLines(e.inline).map((row: Inline[]) =>
    emphasize(row).trim(),
  );
  const text = rows.filter(Boolean).join(" ");
  switch (e.kind) {
    case "page":
      return "===";
    case "heading":
      return heading(text);
    case "character":
      return (
        (spoken && read(text, false) === "character" ? "" : "@") +
        text +
        (e.dual ? " ^" : "")
      );
    case "aside":
      return text;
    case "dialogue":
      return rows
        .map((row) =>
          !row ? "  " : /^(?:~|={3,}$)/.test(row) ? "\\" + row : row,
        )
        .join("\n");
    case "lyric":
      return rows.map((row) => "~" + row).join("\n");
    case "centered":
      return rows
        .filter(Boolean)
        .map((row) => "> " + row + " <")
        .join("\n");
    case "transition":
      return text.endsWith("TO:") && read(text, true) === "transition"
        ? text
        : /^FADE IN:$/.test(text)
          ? text
          : "> " + text;
    case "section":
    case "synopsis":
    case "note":
      return "!" + text;
    default:
      return rows
        .map((row, i) => {
          if (!row) return "";
          const first = !rows[i - 1],
            marked = /^(?:[!>~]|={3,}$)/.test(row);
          return (
            (marked || (first && read(row, !rows[i + 1]) !== "action")
              ? "!"
              : "") + row
          );
        })
        .join("\n");
  }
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
      for (const [k, s] of c.scenes.entries()) {
        let elements = sceneElements(s);
        const opens = elements[0]?.kind === "heading",
          title = one(s.title);
        const line = title && heading(emphasize([{ text: title }]));
        if (opens && title) {
          // The scene has its own heading, so its title names a section.
          if (line !== writeElement(elements[0], false))
            out.push("### " + emphasize([{ text: title }]), "");
        } else if (title) out.push(line, "");
        else if (opens) {
          out.push(writeElement(elements[0], false), "");
          elements = elements.slice(1);
        } else if (k || !elements.length) out.push("." + sceneName(s, k), "");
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
        for (const [at, e] of elements.entries()) {
          const spoken = /^(?:dialogue|aside|lyric)$/.test(
            elements[at + 1]?.kind ?? "",
          );
          out.push(writeElement(e, spoken));
          // The lines of a speech stay together.
          const goesOn =
            /^(?:character|dialogue|aside|lyric)$/.test(e.kind) && spoken;
          if (!goesOn || (e.kind !== "character" && !inSpeech(elements, at)))
            out.push("");
        }
      }
    }
  }
  return out.join("\n").trimEnd() + "\n";
}
/** Whether an element belongs to the speech of a character above it. */
function inSpeech(elements: Element[], at: number) {
  for (let i = at; i >= 0; i--) {
    const { kind } = elements[i];
    if (kind === "character") return true;
    if (kind !== "dialogue" && kind !== "aside" && kind !== "lyric")
      return false;
  }
  return false;
}
