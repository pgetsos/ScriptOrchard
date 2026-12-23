import {
  addText,
  append,
  cleanText,
  inlineText,
  isRun,
  type Inline,
  type Style,
} from "../../shared/doc.ts";
import {
  forgetNames,
  tally,
  type Left,
  type Moved,
  type Reading,
} from "../../shared/imports.ts";
import { layOut, type NoteSource } from "../../shared/layOut.ts";
import {
  blank,
  id,
  type Project,
  type Publishing,
} from "../../shared/model.ts";
import { sceneNumber, type Element, type Kind } from "../../shared/script.ts";
import { ImportError } from "./problem.ts";
import {
  attribute,
  childOf,
  childrenOf,
  parseXml,
  xmlText,
  type Node,
} from "./xml.ts";

// Reads the files of Final Draft 8 and later (.fdx). They are XML: a list of
// paragraphs with a type each. There is no public description of all of it, so
// text in a place this file doesn't know is kept as a snippet and named.

/** The types of paragraphs every script has. Writers can add others. */
const kinds: Record<string, Kind> = {
  "scene heading": "heading",
  action: "action",
  general: "action",
  character: "character",
  parenthetical: "aside",
  dialogue: "dialogue",
  transition: "transition",
  lyrics: "lyric",
  singing: "lyric",
};
/** Parts of a file that hold settings, lists made from the script, or both. */
const settings = new Set(
  (
    "Content TitlePage ScriptNotes HeaderAndFooter ElementSettings SmartType " +
    "Cast Macros MoresAndContinueds Watermarking PageLayout WindowState " +
    "TextState SplitState SceneNumberOptions LockedPages Revisions " +
    "SpellCheckIgnoreLists CharacterHighlighting Actors TagData UserSettings"
  ).split(" "),
);
/** A file has about four of them for each line. */
const mostTags = 1_500_000;

/** The words inside an element, wherever they are. */
const wordsOf = (node: Node) => cleanText(node.textContent ?? "").trim();
/** Paragraphs anywhere below, one line each. */
function linesOf(node: Node): string[] {
  const inner = childrenOf(node);
  if (node.nodeName === "Paragraph" && !childOf(node, "DualDialogue"))
    return [wordsOf(node)].filter(Boolean);
  if (!inner.length) return [wordsOf(node)].filter(Boolean);
  return inner.flatMap(linesOf);
}

const styles: Record<string, keyof Style> = {
  bold: "bold",
  italic: "italic",
  underline: "underline",
  strikeout: "strike",
};
const styleNames = (value: string) => value.toLowerCase().split("+");
const isSpoken = (kind?: Kind) =>
  kind === "character" ||
  kind === "aside" ||
  kind === "dialogue" ||
  kind === "lyric";
/** The run that begins at a place in a line. One that goes on is divided. */
function runAt(inline: Inline[], place: number): Inline | undefined {
  let at = 0;
  for (const [i, part] of inline.entries()) {
    const size = isRun(part) ? part.text.length : 1;
    if (at + size <= place) {
      at += size;
      continue;
    }
    if (at === place || !isRun(part)) return part;
    const second = { ...part, text: part.text.slice(place - at) };
    inline.splice(
      i,
      1,
      { ...part, text: part.text.slice(0, place - at) },
      second,
    );
    return second;
  }
  return inline.at(-1);
}

type Note = NoteSource & {
  text: string;
  /** Counts the letters of the script up to the words it is about. */
  range?: [number, number];
};
function noteOf(node: Node): Note {
  const given = (name: string) => cleanText(attribute(node, name)).trim();
  const range = /^(\d{1,9}),(\d{1,9})$/.exec(given("Range"));
  const name = given("Name") || given("Title");
  return {
    author: (given("WriterName") || given("Author")).slice(0, 200),
    text: [name, ...linesOf(node)].filter(Boolean).join("\n"),
    ...(range ? { range: [Number(range[1]), Number(range[2])] } : {}),
  };
}

export function readFinalDraft(file: Uint8Array): Reading {
  const text = xmlText(file);
  if (!/<FinalDraft[\s>]/.test(text.slice(0, 5000)))
    throw new ImportError("This is not a Final Draft script (.fdx).");
  const root = parseXml(text, mostTags);
  const left = tally<Left>(),
    moved = tally<Moved>();
  const p = blank();
  const today = new Date().toISOString().slice(0, 10);
  const keep = (title: string, lines: string[]) =>
    p.snippets.push({
      id: id(),
      title,
      body: lines.join("\n"),
      pinned: false,
      date: today,
    });

  // Final Draft shows some types in capitals, whatever was typed.
  const loud = new Set<string>();
  for (const setting of childrenOf(root, "ElementSettings"))
    if (
      styleNames(attribute(childOf(setting, "FontSpec"), "Style")).includes(
        "allcaps",
      )
    )
      loud.add(attribute(setting, "Type").toLowerCase());

  const script: Element[] = [];
  const abouts = new Map<Element, NoteSource>();
  /** Where each paragraph starts, as the ranges of notes count. */
  const starts: { from: number; element: Element; skip: number }[] = [];
  let length = 0,
    omitted = 0,
    runs = 0;
  const others = new Map<string, number>();
  const say = (note: Note) => {
    if (!note.text) return;
    const element: Element = { kind: "note", inline: [{ text: note.text }] };
    abouts.set(element, note);
    moved.add("comment");
    return element;
  };

  /** The words of a paragraph. Notes and settings inside it go to `aside`. */
  function inlineOf(node: Node, type: string, aside: Element[]) {
    const inline: Inline[] = [];
    for (const child of childrenOf(node)) {
      const name = child.nodeName;
      if (name === "ScriptNote") {
        const note = say(noteOf(child));
        if (note) aside.push(note);
      } else if (name === "SceneProperties") {
        const lines = childrenOf(child).flatMap((part) =>
          part.nodeName === "SceneArcBeats"
            ? childrenOf(part).map((beat) => {
                const who = attribute(beat, "Name");
                const words = linesOf(beat).join(" ");
                return words && who ? who + ": " + words : words;
              })
            : linesOf(part),
        );
        for (const line of lines)
          if (line) aside.push({ kind: "synopsis", inline: [{ text: line }] });
      } else if (name === "OmittedScene") {
        const lines = linesOf(child);
        if (lines.length) {
          omitted++;
          keep(
            "Omitted scene " + (attribute(node, "Number") || omitted),
            lines,
          );
        }
      } else if (name === "Image" || name === "Picture") left.add("picture");
      else {
        // Anything else that holds words is shown as part of the line.
        const names = styleNames(attribute(child, "Style"));
        const style: Style = {};
        for (const key of names)
          if (Object.hasOwn(styles, key)) style[styles[key]] = true as never;
        if (Number(attribute(child, "RevisionID"))) runs++;
        let words = cleanText(child.textContent ?? "").replace(/\r\n?/g, "\n");
        if (loud.has(type) || names.includes("allcaps"))
          words = words.toUpperCase();
        for (const [i, line] of words.split("\n").entries()) {
          if (i) inline.push({ br: true });
          addText(inline, line, style);
        }
      }
    }
    return inline;
  }
  function paragraph(node: Node, dual?: true) {
    const pair = childOf(node, "DualDialogue");
    if (pair) {
      let speakers = 0;
      for (const line of childrenOf(pair, "Paragraph")) {
        const isName = attribute(line, "Type").toLowerCase() === "character";
        if (isName) speakers++;
        paragraph(line, isName && speakers === 2 ? true : undefined);
      }
      return;
    }
    const name = attribute(node, "Type").trim(),
      type = name.toLowerCase();
    const aside: Element[] = [];
    const inline = inlineOf(node, type, aside);
    if (attribute(node, "StartsNewPage") === "Yes" && script.length)
      script.push({ kind: "page", inline: [] });
    const words = inlineText(inline);
    let kind = Object.hasOwn(kinds, type) ? kinds[type] : undefined;
    if (!kind) {
      if (type === "new act" && words.trim()) {
        script.push({ kind: "section", level: 1, inline });
        length += words.length + 1;
        append(script, aside);
        return;
      }
      if (words.trim() && name) others.set(name, (others.get(name) ?? 0) + 1);
      kind = "action";
    }
    if (kind === "action" && /^center/i.test(attribute(node, "Alignment")))
      kind = "centered";
    const alone = kind === "lyric" && !isSpoken(script.at(-1)?.kind);
    const element: Element = {
      kind,
      inline,
      ...(dual ? { dual } : {}),
      ...(alone ? { alone } : {}),
    };
    if (kind === "heading") {
      const title = cleanText(
        attribute(childOf(node, "SceneProperties"), "Title"),
      ).trim();
      if (title && title !== words.trim())
        script.push({ kind: "section", level: 3, inline: [{ text: title }] });
      number(element, attribute(node, "Number").trim());
    }
    // An empty line has no meaning here, but notes count it.
    if (words.trim()) {
      const last = script.at(-1);
      if (kind === "dialogue" && last?.kind === kind) {
        // Two paragraphs of one speech. In the editor a speech is one.
        last.inline.push({ br: true });
        const skip = inlineText(last.inline).length;
        starts.push({ from: length, element: last, skip });
        append(last.inline, inline);
      } else {
        script.push(element);
        starts.push({ from: length, element, skip: 0 });
      }
    }
    length += words.length + 1;
    append(script, aside);
  }
  /** Scene numbers of a heading. Plain counting is left to our own exports. */
  const numbers: { element: Element; number: string }[] = [];
  const number = (element: Element, value: string) => {
    if (value) numbers.push({ element, number: value });
  };

  for (const node of childrenOf(childOf(root, "Content") ?? root, "Paragraph"))
    paragraph(node);
  if (numbers.some((x, i) => x.number !== String(i + 1)))
    for (const { element, number } of numbers) {
      const text = " #" + number + "#";
      if (sceneNumber("X" + text).number) element.inline.push({ text });
    }
  if (runs) left.add("revision", runs);
  for (const [name, n] of others) moved.add("lineType", n, name);
  moved.add("aside", omitted);

  // Notes with a range stand after the script, in any order.
  const later = childrenOf(root, "ScriptNotes")
    .flatMap((list) => childrenOf(list, "ScriptNote"))
    .map(noteOf);
  addNotes(later);
  function addNotes(notes: Note[]) {
    const after = new Map<Element, Element[]>();
    notes.sort((a, b) => (a.range?.[0] ?? 0) - (b.range?.[0] ?? 0));
    let at = 0;
    for (const note of notes) {
      const [from, to] = note.range ?? [0, 0];
      while (at + 1 < starts.length && starts[at + 1].from <= from) at++;
      const place = starts[at];
      const element = say(note);
      if (!element) continue;
      if (!place) {
        script.push(element);
        continue;
      }
      const skip = place.skip + from - place.from;
      const quote = inlineText(place.element.inline).slice(
        skip,
        place.skip + to - place.from,
      );
      abouts.set(element, {
        author: note.author,
        quote: quote.trim().slice(0, 300),
        at: runAt(place.element.inline, skip),
      });
      const here = after.get(place.element);
      if (here) here.push(element);
      else after.set(place.element, [element]);
    }
    if (!after.size) return;
    const all = script.splice(0);
    for (const element of all)
      script.push(element, ...(after.get(element) ?? []));
  }

  const page = childOf(root, "TitlePage", "Content");
  if (page) {
    const lines = childrenOf(page, "Paragraph").map((node) => ({
      text: wordsOf(node).replace(/\s+/g, " "),
      centred: /^center/i.test(attribute(node, "Alignment")),
    }));
    if (!titlePage(p, lines)) {
      moved.add("titlePage");
      keep(
        "Final Draft title page",
        lines.map((line) => line.text).filter(Boolean),
      );
    }
  }
  const margins = childrenOf(root, "HeaderAndFooter").flatMap((node) =>
    childrenOf(node).filter((part) =>
      childrenOf(part, "Paragraph").some((line) =>
        // Page numbers and the like are labels, not text.
        childrenOf(line, "Text").some((x) => /\p{L}/u.test(wordsOf(x))),
      ),
    ),
  );
  left.add("margin", margins.length);
  for (const tag of childrenOf(
    childOf(root, "TagData", "TagDefinitions") ?? root,
    "TagDefinition",
  ))
    left.add("tag", 1, attribute(tag, "Label"));
  for (const part of childrenOf(root)) {
    if (settings.has(part.nodeName)) continue;
    const lines = linesOf(part);
    if (!lines.length) continue;
    moved.add("part", 1, part.nodeName);
    keep("Final Draft: " + part.nodeName, lines);
  }

  layOut(p, script, (note) => abouts.get(note)!);
  return { project: forgetNames(p), left: left.list(), moved: moved.list() };
}

type Row = { text: string; centred: boolean };
/** Sorts the lines of a title page. False if some are none of the usual ones. */
function titlePage(p: Project, rows: Row[]) {
  const found: Required<
    Pick<Publishing, "credit" | "source" | "draft" | "contact" | "copyright">
  > = { credit: "", source: "", draft: "", contact: "", copyright: "" };
  const add = (key: keyof typeof found, text: string) => {
    found[key] += (found[key] ? "\n" : "") + text;
  };
  let known = true,
    titled = false;
  const names: string[] = [];
  /** The lines after this one, up to an empty one. */
  const block = (at: number) => {
    let end = at;
    while (rows[end]?.text) end++;
    return end;
  };
  for (let i = 0; i < rows.length; i++) {
    const { text, centred } = rows[i];
    if (!text) continue;
    if (!titled) {
      titled = true;
      p.title = text;
    } else if (/^(?:based (?:up)?on|inspired by|adapted from)\b/i.test(text)) {
      const end = block(i);
      add(
        "source",
        rows
          .slice(i, end)
          .map((row) => row.text)
          .join("\n"),
      );
      i = end - 1;
    } else if (!names.length && text.length < 80 && /\bby:?$/i.test(text)) {
      found.credit = text;
      let from = i + 1;
      while (from < rows.length && !rows[from].text) from++;
      const end = block(from);
      names.push(...rows.slice(from, end).map((row) => row.text));
      i = end - 1;
    } else if (!names.length && /^(?:written )?by /i.test(text)) {
      const at = text.toLowerCase().indexOf("by ") + 2;
      found.credit = text.slice(0, at);
      names.push(text.slice(at).trim());
    } else if (/©|\(c\)|\bcopyright\b/i.test(text)) add("copyright", text);
    else if (
      /\b(?:draft|revised|revision)\b/i.test(text) ||
      /^(?:\p{L}{3,12}\.? \d{1,2},? \d{4}|\d{1,2}[./-]\d{1,2}[./-]\d{2,4}|\d{4}-\d{2}-\d{2}|\d{1,2}\.? \p{L}{3,12} \d{4})$/u.test(
        text,
      )
    )
      found.draft += (found.draft ? ", " : "") + text;
    else if (!centred) add("contact", text);
    else known = false;
  }
  // "Nell Tide", "&" and "Sam Mill" stand on lines of their own.
  p.author = names
    .join("\n")
    .replace(/\n?(&|\band\b)\n/gi, " $1 ")
    .replaceAll("\n", ", ");
  const given = Object.entries(found).filter(([, text]) => text);
  if (given.length) p.publishing = Object.fromEntries(given);
  return known;
}
